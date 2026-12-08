import "server-only";
import { actorFromSession, requirePageSession, requireSession, type Session } from "./auth";
import type { Actor } from "./actor";

/** The two panels: the owner's (/admin, every branch) and a branch manager's (/manager, their branch). */
export type Panel = "admin" | "manager";

/** Owner session for /api/admin/* (401 when signed out). */
export async function requireOwner(): Promise<{ session: Session; actor: Actor }> {
  const session = await requireSession("admin", ["owner"]);
  return { session, actor: actorFromSession(session) };
}

/** Page guard of a panel. A manager's session always has a branch; the owner's has none (all branches). */
export async function requirePanel(panel: Panel): Promise<Session> {
  return requirePageSession(panel, `/${panel}/login`);
}

/** Owner-only pages (menu, recipes, staff, settings…). */
export async function requireOwnerPage(): Promise<Session> {
  return requirePanel("admin");
}
