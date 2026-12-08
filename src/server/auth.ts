import "server-only";
import bcrypt from "bcryptjs";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { branches, staff, type StaffRole } from "@/db/schema";
import { portalRole, PORTAL_SITES, portalsOf } from "@/lib/portals";
import type { Actor } from "./actor";
import { AppError, forbidden, notFound, unauthorized } from "./errors";
import { getSettings } from "./settings";
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  signSession,
  verifySession,
  type AppName,
  type Session,
} from "./session";

export type { AppName, Session };

export type StaffApp = Exclude<AppName, "admin">;

// --- sign-in limits (in memory, one server process) ----------------------------------
// An attempt is counted BEFORE anything is awaited, so a burst of parallel guesses gets no more
// tries than one after the other. Wrong tries are limited per person and address (5), per person
// from everywhere (25: one address can't easily lock someone out, many can't guess a PIN), and per
// address (60, a whole café shares one). Each lockout doubles, up to an hour, and is forgotten
// after two quiet hours.
const LOCK_MS = 30_000;
const MAX_LOCK_MS = 60 * 60_000;
const FORGET_MS = 2 * 60 * 60_000;
type Tries = { n: number; until: number; locks: number; last: number };
const g = globalThis as unknown as { __cafeflowTries?: Map<string, Tries> };
const tries = (g.__cafeflowTries ??= new Map());

/** Takes one try on each key, or throws when one of them is locked. */
function takeTry(keys: [key: string, max: number][]) {
  const now = Date.now();
  for (const [key] of keys) {
    const e = tries.get(key);
    if (e && e.until > now) throw new AppError("too_many_attempts", 429, "Too many attempts, wait a moment", { retryInMs: e.until - now });
  }
  for (const [key, max] of keys) {
    const old = tries.get(key);
    const e: Tries = old && now - old.last < FORGET_MS ? old : { n: 0, until: 0, locks: 0, last: now };
    e.n += 1;
    e.last = now;
    if (e.n >= max) {
      e.n = 0;
      e.until = now + Math.min(LOCK_MS * 2 ** e.locks, MAX_LOCK_MS);
      e.locks += 1;
    }
    tries.delete(key); // newest last, so the oldest are forgotten first
    tries.set(key, e);
  }
  for (const key of tries.keys()) {
    if (tries.size <= 5000) break;
    tries.delete(key);
  }
}
/** The try was right: the person's own counters start over, shared ones get it back. */
function giveBack(own: string[], shared: string[]) {
  for (const key of own) tries.delete(key);
  for (const key of shared) {
    const e = tries.get(key);
    if (!e) continue;
    if (e.n > 0) e.n -= 1;
    else {
      // it was this try that reached the limit
      e.until = 0;
      e.locks = Math.max(0, e.locks - 1);
    }
  }
}
async function clientIp(): Promise<string> {
  try {
    const h = await headers();
    return (h.get("cf-connecting-ip") ?? h.get("x-forwarded-for")?.split(",")[0].trim() ?? "local").slice(0, 60);
  } catch {
    return "local"; // outside a request (tests, scripts)
  }
}

// --- cookies --------------------------------------------------------------------
/**
 * Secure cookies only over https. The production server also runs on plain http (localhost and
 * the café's LAN: waiter phones, the POS tablet), where a browser drops a Secure cookie and the
 * login would never stick. Behind an https proxy, x-forwarded-proto is "https".
 */
async function isHttps(): Promise<boolean> {
  const proto = (await headers()).get("x-forwarded-proto");
  return proto?.split(",")[0].trim().toLowerCase() === "https";
}

async function setSessionCookie(session: Session): Promise<void> {
  const token = await signSession(session);
  const jar = await cookies();
  jar.set(SESSION_COOKIE[session.app], token, {
    httpOnly: true,
    sameSite: "lax",
    secure: await isHttps(),
    path: "/",
    maxAge: SESSION_TTL_SECONDS[session.app],
  });
}

/** Signs the same person in again (after changing their own password, so they stay signed in). */
export async function renewSession(session: Session): Promise<void> {
  await setSessionCookie(session);
}

export async function logout(app: AppName): Promise<void> {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE[app]);
}

/**
 * Current session for a portal, or null. The cookie only says who signed in; whether they may still
 * be here is read from the staff row every time, so stopping someone, moving them to another branch,
 * or changing their job, portals, PIN or password takes effect at once.
 */
export async function getSession(app: AppName): Promise<Session | null> {
  const jar = await cookies();
  const session = await verifySession(jar.get(SESSION_COOKIE[app])?.value, app);
  return session && refreshSession(session);
}

/** The session with today's authority, or null when it is no longer valid (also used by open SSE streams). */
export async function refreshSession(session: Session): Promise<Session | null> {
  const [row] = await db
    .select({ name: staff.name, role: staff.role, branchId: staff.branchId, active: staff.active, portals: staff.portals, authChangedAt: staff.authChangedAt })
    .from(staff)
    .where(eq(staff.id, session.staffId));
  if (!row || !row.active || !portalsOf(row.role, row.portals).includes(session.app)) return null;
  if (row.authChangedAt && (session.iat ?? 0) < Math.floor(row.authChangedAt.getTime() / 1000)) return null;
  if (session.app === "admin") return { ...session, name: row.name, role: "owner", branchId: null };
  if (session.branchId === null || (row.branchId !== null && row.branchId !== session.branchId)) return null;
  return { ...session, name: row.name, role: portalRole(session.app, row.role) };
}

/** Like getSession but throws 401/403 (for route handlers and server actions). */
export async function requireSession(app: AppName, roles?: StaffRole[]): Promise<Session> {
  const session = await getSession(app);
  if (!session) throw unauthorized();
  if (roles && !roles.includes(session.role)) throw forbidden("role_not_allowed");
  return session;
}

/** First valid session among the given apps (e.g. an endpoint shared by POS and waiter). */
export async function requireAnySession(apps: AppName[], roles?: StaffRole[]): Promise<Session> {
  for (const app of apps) {
    const session = await getSession(app);
    if (session && (!roles || roles.includes(session.role))) return session;
  }
  throw unauthorized();
}

/** For server-component pages: redirect to the login page when signed out. */
export async function requirePageSession(app: AppName, loginPath: string): Promise<Session> {
  const session = await getSession(app);
  if (!session) redirect(loginPath);
  return session;
}

export function actorFromSession(session: Session): Actor {
  return { staffId: session.staffId, role: session.role, branchId: session.branchId };
}

// --- logins -----------------------------------------------------------------------

/** Owner login (email + password) for /admin. Sets the admin cookie. */
export async function loginOwner(email: string, password: string): Promise<Session> {
  const who = email.toLowerCase().trim();
  const ip = await clientIp();
  const own = [`owner:${who}@${ip}`, `owner:${who}`];
  const shared = [`ip:${ip}`];
  takeTry([[own[0], 5], [own[1], 25], [shared[0], 60]]);
  const [row] = await db
    .select()
    .from(staff)
    .where(and(sql`lower(${staff.email}) = ${who}`, eq(staff.active, true)));
  // Same time for an unknown email as for a wrong password.
  const ok = await bcrypt.compare(password, row?.passwordHash ?? DUMMY_HASH);
  if (!row?.passwordHash || !ok || row.role !== "owner") throw new AppError("invalid_credentials", 401, "Wrong email or password");
  giveBack(own, shared);
  const session: Session = { staffId: row.id, name: row.name, role: "owner", branchId: null, app: "admin" };
  await setSessionCookie(session);
  return session;
}

/**
 * Staff PINs switched off for a while (STAFF_PINS_OFF=1 in .env.local, then restart): staff sign in
 * with their name alone. The owner's password and manager approval PINs are not affected.
 */
export const staffPinsOff = () => process.env.STAFF_PINS_OFF === "1";

/**
 * Name + PIN sign-in to a portal at a branch. A wrong name and a wrong PIN get the same answer, so
 * names can't be probed. Staff tied to another branch are refused; someone with the right PIN at
 * the wrong portal is told which one is theirs. Limits are per person across every portal.
 */
export async function loginStaffPin(input: { app: StaffApp; name: string; pin: string; branchId?: number }): Promise<Session> {
  const typed = normalizeName(input.name);
  const ip = await clientIp();
  const nameKey = `name:${typed}:${input.branchId ?? ""}@${ip}`;
  const ipKey = `ip:${ip}`;
  takeTry([[nameKey, 5], [ipKey, 60]]);
  const wrong = () => new AppError("invalid_login", 401, "Wrong name or PIN");

  const rows = await db.select().from(staff).where(eq(staff.active, true));
  const named = rows.filter((r) => (r.pinHash || staffPinsOff()) && r.role !== "owner" && normalizeName(r.name) === typed);
  // The same name can exist twice ("ويتر 1" at two branches, or a waiter and a cashier): prefer who
  // belongs to this portal, then who works at the chosen branch.
  const here = named.filter((r) => portalsOf(r.role, r.portals).includes(input.app));
  const pool = here.length ? here : named;
  const atBranch = input.branchId === undefined ? [] : pool.filter((r) => r.branchId === input.branchId);
  const matches = atBranch.length ? atBranch : pool.filter((r) => input.branchId === undefined || r.branchId === null || pool.length === 1);
  const row = matches.length === 1 ? matches[0] : null;
  const own = row ? [`staff:${row.id}@${ip}`, `staff:${row.id}`] : [];
  if (row) takeTry([[own[0], 5], [own[1], 25]]);
  const ok = staffPinsOff() || (/^\d{4,6}$/.test(input.pin) && (await bcrypt.compare(input.pin, row?.pinHash ?? DUMMY_HASH)));
  if (!row || !ok) throw wrong();
  giveBack([nameKey, ...own], [ipKey]);

  const mine = portalsOf(row.role, row.portals);
  if (!mine.includes(input.app)) throw new AppError("wrong_portal", 403, "This account belongs to another portal", { portals: mine });

  let branchId = input.branchId ?? row.branchId ?? undefined;
  if (branchId === undefined) {
    const { defaultBranch } = await getSettings();
    const [b] = await db.select({ id: branches.id }).from(branches).where(eq(branches.slug, defaultBranch));
    branchId = b?.id;
  }
  if (!branchId) throw notFound("branch");
  if (row.branchId !== null && row.branchId !== branchId) throw forbidden("staff_other_branch", "This staff member works at another branch");
  const [site] = await db.select({ kind: branches.kind, active: branches.active }).from(branches).where(eq(branches.id, branchId));
  const allowed = PORTAL_SITES[input.app];
  if (!site?.active || (allowed !== "any" && site.kind !== allowed)) throw forbidden("wrong_branch", "Not a site of this portal");

  const session: Session = { staffId: row.id, name: row.name, role: portalRole(input.app, row.role), branchId, app: input.app };
  await setSessionCookie(session);
  return session;
}

/** A bcrypt hash of nothing anyone can type, so an unknown name costs the same time as a real PIN check. */
const DUMMY_HASH = "$2b$10$AvCogBAl9u1z12cTjpUPbe.vR3O68QAWRbCztsWjfwILl4qHgZQWy";

/**
 * Forgiving name match for typed sign-in: case, extra spaces, Arabic diacritics/tatweel, the
 * alef/yaa/taa-marbuta variants and Arabic-Indic digits don't matter ("ويتر ١" = "ويتر 1").
 */
export function normalizeName(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Checks a manager/owner PIN without changing the session (for "manager approval" prompts). */
export async function verifyManagerPin(pin: string, branchId: number): Promise<Actor> {
  const keys = [`approve:${branchId}`, `ip:${await clientIp()}`];
  takeTry([[keys[0], 5], [keys[1], 60]]);
  const rows = await db
    .select()
    .from(staff)
    .where(and(eq(staff.active, true), or(eq(staff.role, "manager"), eq(staff.role, "owner")), or(isNull(staff.branchId), eq(staff.branchId, branchId))));
  for (const row of rows) {
    if (row.pinHash && (await bcrypt.compare(pin, row.pinHash))) {
      giveBack([], keys); // only this try comes back: a real approval must not wipe earlier wrong guesses
      return { staffId: row.id, role: row.role, branchId };
    }
  }
  throw new AppError("invalid_pin", 401, "Wrong PIN");
}

export async function hashSecret(value: string): Promise<string> {
  return bcrypt.hash(value, 10);
}
