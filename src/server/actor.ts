import type { StaffRole } from "@/db/schema";
import { forbidden } from "./errors";

/**
 * Who is performing a staff action. Built from the session by auth.ts (actorFromSession),
 * or constructed directly in tests/scripts. branchId null = may act on every branch (owner in admin).
 */
export type Actor = { staffId: number; role: StaffRole; branchId: number | null };

export const STAFF_ROLES: StaffRole[] = ["owner", "manager", "cashier", "waiter"];
export const CASH_ROLES: StaffRole[] = ["owner", "manager", "cashier"];
export const MANAGER_ROLES: StaffRole[] = ["owner", "manager"];

export function assertRole(actor: Actor, roles: StaffRole[]): void {
  if (!roles.includes(actor.role)) throw forbidden("role_not_allowed", `Role ${actor.role} cannot do this`);
}

export function assertBranch(actor: Actor, branchId: number): void {
  if (actor.branchId !== null && actor.branchId !== branchId) throw forbidden("wrong_branch", "Order belongs to another branch");
}
