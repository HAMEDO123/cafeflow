/**
 * Signed session tokens (jose HS256). No DB, no next/headers, so it also runs in middleware
 * and scripts. Cookies are set by auth.ts.
 */
import { jwtVerify, SignJWT } from "jose";
import type { StaffRole } from "@/db/schema";
import type { Portal } from "@/lib/portals";

/** One session (cookie) per portal, see src/lib/portals.ts. */
export type AppName = Portal;

export type Session = {
  staffId: number;
  name: string;
  role: StaffRole;
  /** Active branch for waiter/pos sessions; null for an all-branch admin session. */
  branchId: number | null;
  app: AppName;
  /** When it was signed (seconds). */
  iat?: number;
};

/** One cookie per app, so a device can be logged into the waiter app and the POS separately. */
export const SESSION_COOKIE: Record<AppName, string> = {
  admin: "cafeflow_admin",
  waiter: "cafeflow_waiter",
  bar: "cafeflow_bar",
  pos: "cafeflow_pos",
  stock: "cafeflow_stock",
  manager: "cafeflow_manager",
  bakery: "cafeflow_bakery",
};

export const SESSION_TTL_SECONDS: Record<AppName, number> = {
  admin: 7 * 24 * 3600,
  waiter: 14 * 3600,
  bar: 14 * 3600,
  pos: 14 * 3600,
  stock: 14 * 3600,
  manager: 14 * 3600,
  bakery: 14 * 3600,
};

function secret(): Uint8Array {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 16) throw new Error("SESSION_SECRET is missing or too short (see .env.local)");
  return new TextEncoder().encode(value);
}

export async function signSession(session: Session): Promise<string> {
  return new SignJWT({ name: session.name, role: session.role, branchId: session.branchId, app: session.app })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(session.staffId))
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS[session.app]}s`)
    .sign(secret());
}

export async function verifySession(token: string | undefined, app: AppName): Promise<Session | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
    if (payload.app !== app || !payload.sub) return null;
    return {
      staffId: Number(payload.sub),
      name: String(payload.name ?? ""),
      role: payload.role as StaffRole,
      branchId: typeof payload.branchId === "number" ? payload.branchId : null,
      app,
      iat: payload.iat,
    };
  } catch {
    return null;
  }
}
