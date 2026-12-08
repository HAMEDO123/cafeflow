/**
 * The portals: one per job, each with its own address, sign-in, session and people. Shared by the
 * server (who may enter, with what authority) and the client (names, links).
 *
 * A person's job (staff.role) gives their main portal. The owner may add extra portals for someone
 * who covers another post (a waiter who also counts stock). Authority comes from the portal, not
 * from the person: whoever is in the stock portal counts blind, whatever their job is.
 */
export const PORTALS = ["admin", "manager", "pos", "waiter", "bar", "stock", "bakery"] as const;
export type Portal = (typeof PORTALS)[number];
export type Role = "owner" | "manager" | "cashier" | "waiter" | "barista" | "stock" | "kitchen";

export const PORTAL_PATH: Record<Portal, string> = { admin: "/admin", manager: "/manager", pos: "/pos", waiter: "/waiter", bar: "/bar", stock: "/stock", bakery: "/bakery" };

/** Cookie with the slug of the branch a device belongs to (set by opening /pos/<branch>, /waiter/<branch> or /bar/<branch>). */
export const DEVICE_BRANCH_COOKIE = "cafeflow_branch";

/** The job each portal belongs to. */
export const PORTAL_ROLE: Record<Portal, Role> = { admin: "owner", manager: "manager", pos: "cashier", waiter: "waiter", bar: "barista", stock: "stock", bakery: "kitchen" };

export const MAIN_PORTAL: Record<Role, Portal> = { owner: "admin", manager: "manager", cashier: "pos", waiter: "waiter", barista: "bar", stock: "stock", kitchen: "bakery" };

/** Which sites can be chosen at sign-in. */
export const PORTAL_SITES: Record<Portal, "store" | "kitchen" | "any" | null> = { admin: null, manager: "any", pos: "store", waiter: "store", bar: "store", stock: "store", bakery: "kitchen" };

/** Portals the owner may add to someone on top of their main one (never the owner's or a manager's). */
export const EXTRA_PORTALS = ["pos", "waiter", "bar", "stock", "bakery"] as const satisfies readonly Portal[];
export type ExtraPortal = (typeof EXTRA_PORTALS)[number];

export const portalsOf = (role: Role, extra: readonly string[]): Portal[] =>
  role === "owner" ? ["admin"] : PORTALS.filter((p) => p === MAIN_PORTAL[role] || ((EXTRA_PORTALS as readonly string[]).includes(p) && extra.includes(p)));

/** The authority a session has: a manager keeps theirs at the till and on the floor, everyone else gets the portal's. */
export const portalRole = (portal: Portal, role: Role): Role => (role === "manager" && (portal === "pos" || portal === "waiter") ? "manager" : PORTAL_ROLE[portal]);
