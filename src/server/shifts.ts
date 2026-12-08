import "server-only";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { branches, payments, refunds, shifts, staff, type PaymentMethod, type Shift, type ShiftKind } from "@/db/schema";
import { assertBranch, assertRole, CASH_ROLES, type Actor } from "./actor";
import { emit } from "./bus";
import { driveTillChanged, openDriveOrders } from "./drive";
import { conflict, invalid, notFound } from "./errors";

/** Cash-drawer shifts. One open shift per staff member; payments attach to the payer's open shift. */

export type ShiftSummary = {
  shift: Shift;
  /** Payment amounts (applied to orders) per method. */
  byMethod: Record<PaymentMethod, number>;
  refundsByMethod: Record<PaymentMethod, number>;
  paymentsCount: number;
  ordersCount: number;
  /** openingCash + cash payments - cash refunds */
  expectedCash: number;
  /** countedCash - expectedCash (null while open) */
  difference: number | null;
};

const zero = (): Record<PaymentMethod, number> => ({ cash: 0, card: 0, cliq: 0, online: 0, app: 0 });

export async function getOpenShift(staffId: number, tx: DbOrTx = db): Promise<Shift | null> {
  const [shift] = await tx.select().from(shifts).where(and(eq(shifts.staffId, staffId), isNull(shifts.closedAt)));
  return shift ?? null;
}

/** Opens a shift at the actor's branch with the counted opening cash (fils). Emits shift.opened. */
/** Who is on the drive-thru window at a branch right now, if anyone. */
export async function getDriveTill(branchId: number, tx: DbOrTx = db): Promise<{ shiftId: number; staffId: number; name: string } | null> {
  const [row] = await tx
    .select({ shiftId: shifts.id, staffId: shifts.staffId, name: staff.name })
    .from(shifts)
    .innerJoin(staff, eq(staff.id, shifts.staffId))
    .where(and(eq(shifts.branchId, branchId), eq(shifts.kind, "drive"), isNull(shifts.closedAt)));
  return row ?? null;
}

export async function openShift(actor: Actor, input: { openingCash: number; branchId?: number; kind?: ShiftKind }): Promise<Shift> {
  assertRole(actor, CASH_ROLES);
  const branchId = actor.branchId ?? input.branchId;
  if (!branchId) throw invalid("branch_required", "Choose a branch");
  if (!Number.isInteger(input.openingCash) || input.openingCash < 0) throw invalid("invalid_amount", "Opening cash must be a whole number of fils");
  if (await getOpenShift(actor.staffId)) throw conflict("shift_already_open", "You already have an open shift");
  const kind = input.kind ?? "counter";
  if (kind === "drive") {
    const [b] = await db.select({ active: branches.driveActive }).from(branches).where(eq(branches.id, branchId));
    if (!b?.active) throw invalid("drive_off", "This branch has no drive-thru");
    if (await getDriveTill(branchId)) throw conflict("drive_till_open", "Someone is already on the drive-thru window");
  }
  const [shift] = await db.insert(shifts).values({ branchId, staffId: actor.staffId, openingCash: input.openingCash, kind }).onConflictDoNothing().returning();
  if (!shift) {
    if (kind === "drive" && !(await getOpenShift(actor.staffId))) throw conflict("drive_till_open", "Someone is already on the drive-thru window");
    throw conflict("shift_already_open", "You already have an open shift");
  }
  emit({ type: "shift.opened", branchId, shiftId: shift.id, staffId: actor.staffId });
  if (kind === "drive") await driveTillChanged(branchId);
  return shift;
}

export async function shiftSummary(shiftId: number, tx: DbOrTx = db): Promise<ShiftSummary> {
  const [shift] = await tx.select().from(shifts).where(eq(shifts.id, shiftId));
  if (!shift) throw notFound("shift", { shiftId });
  const payRows = await tx
    .select({
      method: payments.method,
      amount: sql<number>`coalesce(sum(${payments.amount}), 0)::int`,
      count: sql<number>`count(*)::int`,
      orders: sql<number>`count(distinct ${payments.orderId})::int`,
    })
    .from(payments)
    .where(eq(payments.shiftId, shiftId))
    .groupBy(payments.method);
  const refundRows = await tx
    .select({ method: payments.method, amount: sql<number>`coalesce(sum(${refunds.amount}), 0)::int` })
    .from(refunds)
    .innerJoin(payments, eq(payments.id, refunds.paymentId))
    .where(eq(refunds.shiftId, shiftId))
    .groupBy(payments.method);
  const [ordersRow] = await tx
    .select({ n: sql<number>`count(distinct ${payments.orderId})::int` })
    .from(payments)
    .where(eq(payments.shiftId, shiftId));

  const byMethod = zero();
  let paymentsCount = 0;
  for (const r of payRows) {
    byMethod[r.method] = r.amount;
    paymentsCount += r.count;
  }
  const refundsByMethod = zero();
  for (const r of refundRows) refundsByMethod[r.method] = r.amount;
  const expectedCash = shift.openingCash + byMethod.cash - refundsByMethod.cash;
  return {
    shift,
    byMethod,
    refundsByMethod,
    paymentsCount,
    ordersCount: ordersRow?.n ?? 0,
    expectedCash,
    difference: shift.countedCash == null ? null : shift.countedCash - (shift.expectedCash ?? expectedCash),
  };
}

/**
 * Closes a shift with the counted cash. Staff close their own shift; manager/owner may close
 * anyone's at their branch. Emits shift.closed.
 */
export async function closeShift(actor: Actor, input: { shiftId: number; countedCash: number; note?: string | null }): Promise<ShiftSummary> {
  assertRole(actor, CASH_ROLES);
  if (!Number.isInteger(input.countedCash) || input.countedCash < 0) throw invalid("invalid_amount", "Counted cash must be a whole number of fils");
  const summary = await db.transaction(async (tx) => {
    const [shift] = await tx.select().from(shifts).where(eq(shifts.id, input.shiftId)).for("update");
    if (!shift) throw notFound("shift", { shiftId: input.shiftId });
    assertBranch(actor, shift.branchId);
    if (shift.staffId !== actor.staffId && actor.role === "cashier") throw conflict("not_your_shift", "This is another cashier's shift");
    if (shift.closedAt) throw conflict("shift_closed", "Shift is already closed");
    // Nobody else can take the window's cars or their money: finish them first.
    if (shift.kind === "drive" && (await openDriveOrders(shift.branchId, tx)) > 0) throw conflict("drive_lane_not_empty", "Finish the cars on the drive-thru lane first");
    const before = await shiftSummary(shift.id, tx);
    await tx
      .update(shifts)
      .set({ closedAt: new Date(), countedCash: input.countedCash, expectedCash: before.expectedCash, note: input.note?.trim() || null })
      .where(eq(shifts.id, shift.id));
    return shiftSummary(shift.id, tx);
  });
  emit({ type: "shift.closed", branchId: summary.shift.branchId, shiftId: summary.shift.id, staffId: summary.shift.staffId });
  if (summary.shift.kind === "drive") await driveTillChanged(summary.shift.branchId);
  return summary;
}

export async function listShifts(branchId: number, limit = 30): Promise<Shift[]> {
  return db.select().from(shifts).where(eq(shifts.branchId, branchId)).orderBy(desc(shifts.openedAt)).limit(limit);
}
