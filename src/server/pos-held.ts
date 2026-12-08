import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { posHeldTickets, staff, type PosHeldTicket } from "@/db/schema";
import { assertRole, CASH_ROLES, type Actor } from "./actor";
import { invalid, notFound } from "./errors";

/** Held (parked) cashier tickets, shared by every cashier at the branch. */

export type HeldTicketRow = Omit<PosHeldTicket, "payload"> & { staffName: string | null };
export type HoldInput = { label: string; payload: Record<string, unknown>; total: number; itemsCount: number };

const MAX_HELD = 50;

function branchOf(actor: Actor): number {
  if (actor.branchId === null) throw invalid("branch_required", "Choose a branch");
  return actor.branchId;
}

export async function listHeld(actor: Actor): Promise<HeldTicketRow[]> {
  assertRole(actor, CASH_ROLES);
  const rows = await db
    .select({
      id: posHeldTickets.id,
      branchId: posHeldTickets.branchId,
      staffId: posHeldTickets.staffId,
      label: posHeldTickets.label,
      total: posHeldTickets.total,
      itemsCount: posHeldTickets.itemsCount,
      createdAt: posHeldTickets.createdAt,
      staffName: staff.name,
    })
    .from(posHeldTickets)
    .leftJoin(staff, eq(staff.id, posHeldTickets.staffId))
    .where(eq(posHeldTickets.branchId, branchOf(actor)))
    .orderBy(desc(posHeldTickets.createdAt));
  return rows;
}

export async function holdTicket(actor: Actor, input: HoldInput): Promise<PosHeldTicket> {
  assertRole(actor, CASH_ROLES);
  const branchId = branchOf(actor);
  const existing = await db.$count(posHeldTickets, eq(posHeldTickets.branchId, branchId));
  if (existing >= MAX_HELD) throw invalid("too_many_held", "Too many held tickets");
  const [row] = await db
    .insert(posHeldTickets)
    .values({
      branchId,
      staffId: actor.staffId,
      label: input.label.trim().slice(0, 80) || "—",
      payload: input.payload,
      total: Math.max(0, Math.round(input.total)),
      itemsCount: Math.max(0, Math.round(input.itemsCount)),
    })
    .returning();
  return row;
}

/** Takes a held ticket back (it is removed from the list) and returns its payload. */
export async function recallHeld(actor: Actor, id: number): Promise<PosHeldTicket> {
  assertRole(actor, CASH_ROLES);
  const [row] = await db
    .delete(posHeldTickets)
    .where(and(eq(posHeldTickets.id, id), eq(posHeldTickets.branchId, branchOf(actor))))
    .returning();
  if (!row) throw notFound("held");
  return row;
}

export async function discardHeld(actor: Actor, id: number): Promise<{ ok: true }> {
  await recallHeld(actor, id);
  return { ok: true };
}
