import "server-only";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { branches, orders, tables, waiterCalls, type CallKind, type WaiterCall } from "@/db/schema";
import { assertBranch, assertRole, STAFF_ROLES, type Actor } from "./actor";
import { emit } from "./bus";
import { conflict, notFound } from "./errors";
import { OPEN_STATUSES } from "./orders";
import { tableBusyFor } from "./table-session";


/**
 * Customer calls the waiter (or asks for the bill) from the table QR.
 * An open call of the same kind for the table is reused, so repeated taps don't spam.
 * Emits call.created (only when a new call is made).
 */
export async function createCall(token: string, kind: CallKind, guest: string | null = null): Promise<{ call: WaiterCall; created: boolean }> {
  const [row] = await db
    .select({ table: tables, branchActive: branches.active })
    .from(tables)
    .innerJoin(branches, eq(branches.id, tables.branchId))
    .where(eq(tables.token, token));
  if (!row || !row.table.active || !row.branchActive) throw notFound("table");
  const table = row.table;
  const [open] = await db
    .select({ id: orders.id })
    .from(orders)
    .where(and(eq(orders.tableId, table.id), inArray(orders.status, OPEN_STATUSES)))
    .limit(1);
  if (tableBusyFor(table.sessionId, !!open, guest)) throw conflict("table_busy", "Someone is already seated at this table");

  const [existing] = await db
    .select()
    .from(waiterCalls)
    .where(and(eq(waiterCalls.tableId, table.id), eq(waiterCalls.kind, kind)))
    .orderBy(desc(waiterCalls.id))
    .limit(1);
  // An open call is reused (a double tap rings once). Once the waiter answered it, a new tap is a new call:
  // the guest is told the waiter is coming, so the waiter must hear about it.
  if (existing && existing.status === "open") return { call: existing, created: false };

  const [call] = await db.insert(waiterCalls).values({ tableId: table.id, kind }).onConflictDoNothing().returning();
  if (!call) {
    const [open] = await db.select().from(waiterCalls).where(and(eq(waiterCalls.tableId, table.id), eq(waiterCalls.kind, kind), eq(waiterCalls.status, "open")));
    if (open) return { call: open, created: false };
    throw conflict("call_done", "Call was already handled");
  }
  emit({ type: "call.created", branchId: table.branchId, tableId: table.id, callId: call.id, kind });
  return { call, created: true };
}

export type OpenCall = WaiterCall & { tableLabel: string };

/** Open calls for a branch, oldest first. */
export async function listOpenCalls(branchId: number): Promise<OpenCall[]> {
  const rows = await db
    .select({ call: waiterCalls, tableLabel: tables.label })
    .from(waiterCalls)
    .innerJoin(tables, eq(tables.id, waiterCalls.tableId))
    .where(and(eq(tables.branchId, branchId), eq(waiterCalls.status, "open")))
    .orderBy(asc(waiterCalls.createdAt));
  return rows.map((r) => ({ ...r.call, tableLabel: r.tableLabel }));
}

/** Staff marks a call handled. Emits call.done. */
export async function markCallDone(actor: Actor, callId: number): Promise<WaiterCall> {
  assertRole(actor, STAFF_ROLES);
  const [row] = await db
    .select({ call: waiterCalls, branchId: tables.branchId })
    .from(waiterCalls)
    .innerJoin(tables, eq(tables.id, waiterCalls.tableId))
    .where(eq(waiterCalls.id, callId));
  if (!row) throw notFound("call", { callId });
  assertBranch(actor, row.branchId);
  if (row.call.status === "done") throw conflict("call_done", "Call was already handled");
  const [call] = await db
    .update(waiterCalls)
    .set({ status: "done", doneAt: new Date(), doneBy: actor.staffId })
    .where(eq(waiterCalls.id, callId))
    .returning();
  emit({ type: "call.done", branchId: row.branchId, tableId: call.tableId, callId: call.id, kind: call.kind });
  return call;
}
