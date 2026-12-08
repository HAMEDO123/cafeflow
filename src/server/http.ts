import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import type { StaffRole } from "@/db/schema";
import type { Actor } from "./actor";
import { actorFromSession, requireAnySession, type AppName, type Session } from "./auth";
import { AppError, invalid, isAppError } from "./errors";

/**
 * Helpers that keep route handlers thin:
 *   export const POST = handle(async (req, { params }) => { ...; return data; });
 * Returned values become JSON; AppErrors become { error: { code, message, details } }.
 */

export type ApiErrorBody = { error: { code: string; message: string; details?: Record<string, unknown> } };

export function errorResponse(err: unknown): NextResponse<ApiErrorBody> {
  if (isAppError(err)) {
    return NextResponse.json({ error: { code: err.code, message: err.message, details: err.details } }, { status: err.status });
  }
  console.error("[api] unexpected error", err);
  return NextResponse.json({ error: { code: "server_error", message: "Something went wrong" } }, { status: 500 });
}

/** Cookies also travel on requests started by other sites under the same domain: refuse their writes. */
function assertSameSite(req: NextRequest) {
  if (req.method === "GET" || req.method === "HEAD") return;
  const site = req.headers.get("sec-fetch-site");
  if (site) {
    if (site !== "same-origin" && site !== "none") throw new AppError("cross_site", 403, "Cross-site request refused");
    return;
  }
  const origin = req.headers.get("origin");
  if (origin && origin !== "null") {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    if (new URL(origin).host !== host) throw new AppError("cross_site", 403, "Cross-site request refused");
  }
}

const MAX_JSON = 3 * 1024 * 1024;

export function handle<Ctx = unknown>(fn: (req: NextRequest, ctx: Ctx) => Promise<unknown>) {
  return async (req: NextRequest, ctx: Ctx): Promise<Response> => {
    try {
      assertSameSite(req);
      const out = await fn(req, ctx);
      if (out instanceof Response) return out;
      return NextResponse.json(out ?? { ok: true });
    } catch (err) {
      return errorResponse(err);
    }
  };
}

export async function readJson<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_JSON) throw new AppError("too_large", 413, "Body too large");
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw invalid("invalid_json", "Body must be JSON");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw invalid("invalid_input", "Invalid input", {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return parsed.data;
}

export function readQuery<S extends z.ZodType>(req: NextRequest, schema: S): z.infer<S> {
  const parsed = schema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) {
    throw invalid("invalid_input", "Invalid query", {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return parsed.data;
}

const APPS: AppName[] = ["pos", "waiter", "admin"];

/** Endpoints of the owner's panel also serve the manager's, and the stock ones the bakery's (roles decide what each may do). */
const withTwins = (apps: AppName[]): AppName[] => [...new Set(apps.flatMap((a): AppName[] => (a === "admin" ? ["admin", "manager"] : a === "stock" ? ["stock", "bakery"] : [a])))];

/**
 * Resolves the staff session for an endpoint shared by several portals. The client says which
 * portal it is (`x-cafeflow-app` header, or `?app=` on plain links): only that session counts, so a
 * device signed in to two portals never acts with the other one's authority.
 */
export async function staffSession(req: NextRequest, apps: AppName[] = APPS, roles?: StaffRole[]): Promise<Session> {
  const preferred = (req.headers.get("x-cafeflow-app") ?? req.nextUrl.searchParams.get("app")) as AppName | null;
  const all = withTwins(apps);
  const order = preferred && all.includes(preferred) ? [preferred] : all;
  const session = await requireAnySession(order, roles);
  // The screen shows one branch and the browser is signed in at another: never act for the other.
  const shown = Number(req.headers.get("x-cafeflow-branch"));
  if (shown && session.branchId !== null && session.branchId !== shown) throw new AppError("branch_changed", 409, "Signed in at another branch");
  return session;
}

export async function staffActor(req: NextRequest, apps: AppName[] = APPS, roles?: StaffRole[]): Promise<{ actor: Actor; session: Session }> {
  const session = await staffSession(req, apps, roles);
  return { actor: actorFromSession(session), session };
}

/** Branch to read for list endpoints: the session's branch, or ?branch=<id> for all-branch sessions. */
export function branchFor(session: Session, req: NextRequest): number {
  if (session.branchId !== null) return session.branchId;
  const q = Number(req.nextUrl.searchParams.get("branch"));
  if (!Number.isInteger(q) || q <= 0) throw new AppError("branch_required", 422, "Pass ?branch=<id>");
  return q;
}

/** Counting staff (stock and bakery portals) get a bare answer: results would reveal quantities or costs. */
export const blindSession = (session: Session) => session.app === "stock" || session.app === "bakery";

export const intParam = (value: string, name = "id"): number => {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw invalid("invalid_input", `Bad ${name}`);
  return n;
};
