import "server-only";
import type { NextRequest } from "next/server";
import { cookies } from "next/headers";

/**
 * Table sessions: the first phone that orders from a table's QR "holds" the table (a random id
 * in tables.session_id, the same id in an httpOnly cookie on that phone). While held, any other
 * phone scanning the QR gets the "table is busy" screen. Staff end the session with "clear table".
 */

/** Cookie name per table, from the token (tokens are random, so names never collide). */
export function tableCookieName(token: string): string {
  return `cafeflow_t_${token.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24)}`;
}

/** Busy for this phone: someone else holds the table, or an order is open that nobody holds (older or staff-made). */
export function tableBusyFor(sessionId: string | null, hasOpenOrder: boolean, guest: string | null): boolean {
  if (sessionId) return sessionId !== guest;
  return hasOpenOrder;
}

/** The table cookie this phone sent (server components and route handlers). */
export async function readGuest(token: string): Promise<string | null> {
  return (await cookies()).get(tableCookieName(token))?.value ?? null;
}

/** Hands the session id to the phone that just claimed the table. */
export async function writeGuest(req: NextRequest, token: string, sessionId: string): Promise<void> {
  const https = req.headers.get("x-forwarded-proto") === "https" || req.nextUrl.protocol === "https:";
  (await cookies()).set(tableCookieName(token), sessionId, {
    httpOnly: true,
    sameSite: "lax",
    secure: https,
    path: "/",
    maxAge: 60 * 60 * 24,
  });
}
