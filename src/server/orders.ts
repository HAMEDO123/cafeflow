import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, type DbOrTx, type Tx } from "@/db";
import {
  branches,
  feedback,
  driveGuests,
  orderItems,
  orders,
  payments,
  posApprovals,
  posOrderDiscounts,
  refunds,
  shifts,
  tables,
  waiterCalls,
  type ItemStatus,
  type Order,
  type OrderItem,
  type OrderSource,
  type OrderStatus,
  type OrderType,
  type DeliveryApp,
  type Payment,
  type Refund,
  onlinePayments,
  type OnlinePayment,
  type OfflineInfo,
  type OptionSnapshot,
  type SizeSnapshot,
} from "@/db/schema";
import { assertBranch, assertRole, CASH_ROLES, MANAGER_ROLES, STAFF_ROLES, type Actor } from "./actor";
import { emitAll, type BusEvent, type OrderEventReason } from "./bus";
import { AppError, conflict, forbidden, invalid, notFound } from "./errors";
import {
  amountDue,
  computeTotals,
  paymentStatusFor,
  planPayment,
  planRefund,
  type PaymentInput,
  type RefundInput,
} from "./order-math";
import { computeDiscounts, isValidRule, netLineValues, type DiscountRule } from "./pos-math";
import { computeLine, loadPricingProducts, priceLines, type LineInput, type PricedLine } from "./pricing";
import { ammanNow } from "@/lib/offers";
import { getSettings } from "./settings";
import { afterStockChange, deductSaleItems, mergeTouch, reverseSaleItems, wasteMadeItems, type StockTouch } from "./stock";
import { logApproval, requireApproval, spendApproval, type Approval } from "./pos-approval";
import { tableBusyFor } from "./table-session";
import { counterTillOpen, driveTillOpen } from "./drive";
import { feedbackCode } from "./feedback";
import { businessDate } from "./time";

export type { LineInput, PaymentInput, RefundInput };

export const OPEN_STATUSES: OrderStatus[] = ["pending", "accepted", "ready", "served"];
export const MAX_PENDING_ROUNDS = 3;
export const MAX_ORDER_NOTE = 300;

/** Allowed manual status changes (setStatus). Rounds are accepted via acceptRound. */
const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending: ["accepted", "cancelled"],
  accepted: ["ready", "served", "closed", "cancelled"],
  ready: ["accepted", "served", "closed", "cancelled"],
  served: ["ready", "closed", "cancelled"],
  closed: [],
  cancelled: [],
};

export type OrderDetail = Order & {
  tableLabel: string | null;
  items: OrderItem[];
  payments: Payment[];
  refunds: Refund[];
};

export type OrderWithItems = Order & { tableLabel: string | null; items: OrderItem[] };

// ---------------------------------------------------------------------------
// internals

async function lockOrder(tx: Tx, orderId: string): Promise<Order> {
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) throw notFound("order");
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
  if (!order) throw notFound("order", { orderId });
  return order;
}

async function loadItems(tx: Tx, orderId: string): Promise<OrderItem[]> {
  return tx.select().from(orderItems).where(eq(orderItems.orderId, orderId)).orderBy(asc(orderItems.addedRound), asc(orderItems.id));
}

/**
 * The order's discount with today's items: the stored rules (percent or amount, per line and for the
 * order) are applied again, so a void, a rejected round or a new one never leaves a stale amount.
 * Orders without stored rules keep their amount.
 */
async function currentDiscount(tx: Tx, order: Pick<Order, "id" | "discount">, items: OrderItem[]): Promise<number> {
  const [row] = await tx.select().from(posOrderDiscounts).where(eq(posOrderDiscounts.orderId, order.id));
  if (!row) return order.discount;
  const live = items.filter((i) => i.status !== "void");
  const ids = new Set(live.map((i) => i.id));
  const rules = new Map(row.lines.filter((l) => ids.has(l.itemId)).map((l) => [l.itemId, { kind: l.kind, value: l.value } satisfies DiscountRule]));
  const b = computeDiscounts(
    live.map((i) => ({ key: i.id, total: i.total })),
    rules,
    row.orderDiscount,
  );
  const lines = [...rules].map(([itemId, r]) => ({ itemId, ...r, amount: b.lines.find((l) => l.key === itemId)?.amount ?? 0 }));
  await tx
    .update(posOrderDiscounts)
    .set({ lines, orderDiscount: row.orderDiscount ? { ...row.orderDiscount, amount: b.orderAmount } : null })
    .where(eq(posOrderDiscounts.orderId, order.id));
  return b.total;
}

/** Recomputes subtotal/discount/total/tax/payment status from the items and saves them. */
async function recalc(tx: Tx, order: Order, patch: Partial<Order> = {}): Promise<Order> {
  const { taxRate } = await getSettings(tx);
  const items = await loadItems(tx, order.id);
  const merged = { ...order, ...patch };
  const totals = computeTotals(items, await currentDiscount(tx, merged, items), taxRate, merged.credit);
  const finished = merged.status === "closed" || merged.status === "cancelled";
  const paymentStatus = paymentStatusFor({ total: totals.total, paidTotal: merged.paidTotal, refundedTotal: merged.refundedTotal }, finished);
  const [updated] = await tx
    .update(orders)
    .set({ ...patch, ...totals, paymentStatus, updatedAt: new Date() })
    .where(eq(orders.id, order.id))
    .returning();
  // Closing a table's order (usually by payment) doesn't free the table: the guests are still
  // seated. A table nobody's phone holds yet (POS-made or older orders) gets held by staff, so the
  // QR shows "busy" until a waiter clears it. clearTable() releases it right after in the same tx.
  if (patch.status === "closed" && updated.tableId !== null) {
    const [held] = await tx.select({ sessionId: tables.sessionId }).from(tables).where(eq(tables.id, updated.tableId));
    let session = held?.sessionId ?? null;
    if (!session) {
      session = `staff-${randomUUID()}`;
      await tx.update(tables).set({ sessionId: session, sessionStartedAt: new Date() }).where(eq(tables.id, updated.tableId));
    }
    // Tie the order to the session so the waiter still sees it on the held table.
    if (updated.tableSession !== session) {
      const [tied] = await tx.update(orders).set({ tableSession: session }).where(eq(orders.id, updated.id)).returning();
      return tied;
    }
  }
  return updated;
}

async function nextOrderNumber(tx: Tx, branchId: number, day: string): Promise<number> {
  // Serialize numbering per branch; released at commit.
  await tx.execute(sql`select pg_advisory_xact_lock(7301, ${branchId})`);
  const [row] = await tx
    .select({ n: sql<number>`coalesce(max(${orders.number}), 0)::int` })
    .from(orders)
    .where(and(eq(orders.branchId, branchId), eq(orders.businessDate, day)));
  return (row?.n ?? 0) + 1;
}

/** The next drive-thru number of the branch today. Call after nextOrderNumber: its lock covers this too. */
async function nextDriveNumber(tx: Tx, branchId: number, day: string): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`coalesce(max(${orders.driveNumber}), 0)::int` })
    .from(orders)
    .where(and(eq(orders.branchId, branchId), eq(orders.businessDate, day)));
  return (row?.n ?? 0) + 1;
}

/** A guest's name as they typed it, tidied: one line, at most 40 characters. */
const cleanGuestName = (name: string | null | undefined) => name?.replace(/\s+/g, " ").trim().slice(0, 40) || null;

async function insertLines(tx: Tx, orderId: string, lines: PricedLine[], round: number, status: ItemStatus, by: number | null = null): Promise<number[]> {
  const rows = await tx.insert(orderItems).values(
    lines.map((l) => ({
      orderId,
      productId: l.productId,
      nameAr: l.nameAr,
      nameEn: l.nameEn,
      size: l.size,
      options: l.options,
      qty: l.qty,
      unitPrice: l.unitPrice,
      offerPercent: l.offerPercent ?? null,
      total: l.total,
      note: l.note,
      status,
      acceptedAt: status === "accepted" ? new Date() : null,
      acceptedBy: status === "accepted" ? by : null,
      addedRound: round,
    })),
  ).returning({ id: orderItems.id });
  return rows.map((r) => r.id);
}

function base(order: Order) {
  return {
    branchId: order.branchId,
    orderId: order.id,
    tableId: order.tableId,
    number: order.number,
    source: order.source,
    status: order.status,
    paymentStatus: order.paymentStatus,
    ...(order.driveNumber !== null ? { driveNumber: order.driveNumber } : {}),
  };
}

const updated = (order: Order, reason: OrderEventReason, round?: number): BusEvent => ({
  type: "order.updated",
  reason,
  ...(round !== undefined ? { round } : {}),
  ...base(order),
});

function cleanNote(note: string | null | undefined): string | null {
  const text = note?.trim() || null;
  if (text && text.length > MAX_ORDER_NOTE) throw invalid("note_too_long", `Note is longer than ${MAX_ORDER_NOTE} characters`);
  return text;
}

/**
 * Runs a mutation in a transaction and emits its events after commit. Mutations that move stock
 * (inventory deduction / reversal, see stock.ts) return `stock`; availability is re-checked after
 * commit and can never make the mutation fail.
 */
async function run<T>(fn: (tx: Tx) => Promise<{ result: T; events: BusEvent[]; stock?: StockTouch | null }>): Promise<T> {
  const { result, events, stock } = await db.transaction(fn);
  emitAll(events); // only after commit
  await afterStockChange(stock ?? null);
  return result;
}

async function resolveTable(tx: Tx, token: string) {
  const [row] = await tx
    .select({ table: tables, branchActive: branches.active })
    .from(tables)
    .innerJoin(branches, eq(branches.id, tables.branchId))
    .where(eq(tables.token, token));
  if (!row || !row.table.active || !row.branchActive) throw notFound("table");
  return row.table;
}

async function findOpenTableOrder(tx: Tx, tableId: number, lock = false): Promise<Order | undefined> {
  const q = tx
    .select()
    .from(orders)
    .where(and(eq(orders.tableId, tableId), inArray(orders.status, OPEN_STATUSES)))
    .orderBy(desc(orders.createdAt))
    .limit(1);
  const [order] = lock ? await q.for("update") : await q;
  return order;
}

// ---------------------------------------------------------------------------
// customer (QR) - public, scoped by table token

/** `guest` is the table cookie of the phone ordering (see table-session.ts). */
export type QrOrderInput = { token: string; items: LineInput[]; note?: string | null; guest?: string | null; guestName?: string | null };
/** `session` goes into the phone's table cookie (the route sets it; never sent in the JSON). */
export type QrOrderResult = { orderId: string; number: number; round: number; created: boolean; session: string };

/**
 * Customer places an order from the table QR. Creates the table's order, or adds a new
 * round to the table's open order. Items wait as `pending` until a waiter accepts the round.
 * Emits order.created (new) or order.updated{reason:"round_added"}.
 */
export async function placeQrOrder(input: QrOrderInput): Promise<QrOrderResult> {
  return run<QrOrderResult>(async (tx) => {
    const table = await resolveTable(tx, input.token);
    const lines = await priceLines(input.items, { branchId: table.branchId, tx });
    const note = cleanNote(input.note);
    const guestName = cleanGuestName(input.guestName);
    // Serialize concurrent submissions from the same table.
    await tx.execute(sql`select pg_advisory_xact_lock(7302, ${table.id})`);
    const open = await findOpenTableOrder(tx, table.id, true);

    // Only the phone holding the table may order; the first order claims a free table.
    const [held] = await tx.select({ sessionId: tables.sessionId }).from(tables).where(eq(tables.id, table.id)).for("update");
    if (tableBusyFor(held.sessionId, !!open, input.guest ?? null)) throw conflict("table_busy", "Someone is already seated at this table");
    const tableEvents: BusEvent[] = [];
    let session = held.sessionId;
    if (!session) {
      session = randomUUID();
      await tx.update(tables).set({ sessionId: session, sessionStartedAt: new Date() }).where(eq(tables.id, table.id));
      tableEvents.push({ type: "table.updated", branchId: table.branchId, tableId: table.id, reason: "claimed" });
    }

    if (!open) {
      const day = businessDate();
      const number = await nextOrderNumber(tx, table.branchId, day);
      const [created] = await tx
        .insert(orders)
        .values({ branchId: table.branchId, number, businessDate: day, source: "qr", type: "dine_in", tableId: table.id, tableSession: session, note, guestName, status: "pending" })
        .returning();
      await insertLines(tx, created.id, lines, 1, "pending");
      const order = await recalc(tx, created);
      return {
        result: { orderId: order.id, number: order.number, round: 1, created: true, session },
        events: [...tableEvents, { type: "order.created", ...base(order) }],
      };
    }

    const items = await loadItems(tx, open.id);
    const pendingRounds = new Set(items.filter((i) => i.status === "pending").map((i) => i.addedRound));
    if (pendingRounds.size >= MAX_PENDING_ROUNDS) throw conflict("too_many_pending_rounds", "Please wait for the waiter to confirm your previous order");
    const round = Math.max(0, ...items.map((i) => i.addedRound)) + 1;
    await insertLines(tx, open.id, lines, round, "pending");
    const patch: Partial<Order> = { ...(note ? { note: open.note ? `${open.note}\n${note}` : note } : {}), ...(guestName && !open.guestName ? { guestName } : {}) };
    const order = await recalc(tx, open, patch);
    return {
      result: { orderId: order.id, number: order.number, round, created: false, session },
      events: [...tableEvents, updated(order, "round_added", round)],
    };
  });
}

export type TableView = {
  table: { id: number; label: string; branchId: number };
  branch: { id: number; slug: string; nameAr: string; nameEn: string };
  order: (Omit<OrderWithItems, "createdBy" | "servedBy"> & { rounds: { round: number; status: "pending" | "accepted" | "rejected" }[]; /** To rate it once it's made. */ feedback: { code: string; rated: boolean } }) | null;
  openCalls: { id: number; kind: "waiter" | "bill"; createdAt: Date }[];
  /** Another phone holds the table: show "busy" (no order or calls are included). */
  busy: boolean;
};

/**
 * Everything the customer page shows for a table: branch, the open order (if any) and open calls.
 * `guest` is the phone's table cookie; a phone that doesn't hold a held table gets `busy` only.
 */
export async function getTableView(token: string, guest: string | null = null): Promise<TableView> {
  const [row] = await db
    .select({ table: tables, branch: branches })
    .from(tables)
    .innerJoin(branches, eq(branches.id, tables.branchId))
    .where(eq(tables.token, token));
  if (!row || !row.table.active || !row.branch.active) throw notFound("table");
  const { table, branch } = row;

  const [open] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.tableId, table.id), inArray(orders.status, OPEN_STATUSES)))
    .orderBy(desc(orders.createdAt))
    .limit(1);
  const branchView = { id: branch.id, slug: branch.slug, nameAr: branch.nameAr, nameEn: branch.nameEn };
  const tableView = { id: table.id, label: table.label, branchId: table.branchId };
  if (tableBusyFor(table.sessionId, !!open, guest)) return { table: tableView, branch: branchView, order: null, openCalls: [], busy: true };
  let order: TableView["order"] = null;
  if (open) {
    order = await guestOrder(open, table.label);
  }
  const openCalls = await db
    .select({ id: waiterCalls.id, kind: waiterCalls.kind, createdAt: waiterCalls.createdAt })
    .from(waiterCalls)
    .where(and(eq(waiterCalls.tableId, table.id), eq(waiterCalls.status, "open")));

  return { table: tableView, branch: branchView, order, openCalls, busy: false };
}

/** An order as its guest sees it: no staff, with the state of each round. */
async function guestOrder(open: Order, tableLabel: string | null): Promise<NonNullable<TableView["order"]>> {
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, open.id)).orderBy(asc(orderItems.addedRound), asc(orderItems.id));
  const byRound = new Map<number, ItemStatus[]>();
  for (const i of items) byRound.set(i.addedRound, [...(byRound.get(i.addedRound) ?? []), i.status]);
  const rounds = [...byRound.entries()].map(([round, statuses]) => ({
    round,
    status: statuses.includes("pending") ? ("pending" as const) : statuses.every((st) => st === "void") ? ("rejected" as const) : ("accepted" as const),
  }));
  const { createdBy: _createdBy, servedBy: _servedBy, ...rest } = open;
  void _createdBy;
  void _servedBy;
  const rated = (await db.$count(feedback, eq(feedback.orderId, open.id))) > 0;
  return { ...rest, tableLabel, items, rounds, feedback: { code: feedbackCode(open.id), rated } };
}

// ---------------------------------------------------------------------------
// customer (drive-thru) - public, one QR per branch, an order per phone

/** Orders nobody accepted yet, per branch: past this the lane is full (or someone is playing). */
export const MAX_DRIVE_PENDING = 40;
export const MAX_CAR_INFO = 40;
/** A forgotten order of another day never blocks a phone or the lane. */
const DRIVE_RECENT = sql`${orders.createdAt} > now() - interval '12 hours'`;

async function resolveDrive(tx: Tx, token: string) {
  const [branch] = token ? await tx.select().from(branches).where(eq(branches.driveToken, token)) : [];
  if (!branch || !branch.active || branch.kind !== "store") throw notFound("drive");
  return branch;
}

async function findOpenDriveOrder(tx: Tx | typeof db, branchId: number, guest: string): Promise<Order | undefined> {
  const [row] = await tx
    .select({ order: orders })
    .from(orders)
    .innerJoin(driveGuests, eq(driveGuests.orderId, orders.id))
    .where(and(eq(driveGuests.guestKey, guest), eq(orders.branchId, branchId), eq(orders.type, "drive_thru"), inArray(orders.status, OPEN_STATUSES), DRIVE_RECENT))
    .orderBy(desc(orders.createdAt))
    .limit(1);
  return row?.order;
}

/** A guest may add to the order until it is made or paid; after that they ask at the window. */
export const driveMayAdd = (o: Pick<Order, "status" | "paidTotal">): boolean => (o.status === "pending" || o.status === "accepted") && o.paidTotal === 0;

export type DriveOrderInput = { token: string; guest: string; items: LineInput[]; note?: string | null; carInfo?: string | null; guestName?: string | null };
export type DriveOrderResult = { orderId: string; number: number; driveNumber: number; round: number; created: boolean };

/**
 * A phone orders from the branch's drive-thru QR: a new order with its own number, or a round added
 * to this phone's open one. Waits for the cashier. Emits order.created or order.updated{round_added}.
 */
export async function placeDriveOrder(input: DriveOrderInput): Promise<DriveOrderResult> {
  return run<DriveOrderResult>(async (tx) => {
    const branch = await resolveDrive(tx, input.token);
    // Taking orders needs someone at the window.
    if (!branch.driveActive || !branch.driveOpen || !(await driveTillOpen(branch.id, tx))) throw conflict("drive_closed", "The drive-thru is closed right now");
    const lines = await priceLines(input.items, { branchId: branch.id, tx });
    const note = cleanNote(input.note);
    const carInfo = input.carInfo?.trim().slice(0, MAX_CAR_INFO) || null;
    const guestName = cleanGuestName(input.guestName);
    // One order at a time per phone.
    await tx.execute(sql`select pg_advisory_xact_lock(7303, hashtext(${input.guest}))`);
    const found = await findOpenDriveOrder(tx, branch.id, input.guest);

    if (!found) {
      // The window has to know which car is theirs.
      if (!carInfo) throw invalid("car_required", "Tell us your car");
      const waiting = await tx.$count(orders, and(eq(orders.branchId, branch.id), eq(orders.type, "drive_thru"), eq(orders.status, "pending"), DRIVE_RECENT));
      if (waiting >= MAX_DRIVE_PENDING) throw conflict("drive_busy", "Too many orders are waiting");
      const day = businessDate();
      const number = await nextOrderNumber(tx, branch.id, day);
      const driveNumber = await nextDriveNumber(tx, branch.id, day);
      const [created] = await tx
        .insert(orders)
        .values({ branchId: branch.id, number, driveNumber, carInfo, guestName, businessDate: day, source: "qr", type: "drive_thru", note, status: "pending" })
        .returning();
      await tx.insert(driveGuests).values({ orderId: created.id, guestKey: input.guest });
      await insertLines(tx, created.id, lines, 1, "pending");
      const order = await recalc(tx, created);
      return { result: { orderId: order.id, number: order.number, driveNumber, round: 1, created: true }, events: [{ type: "order.created", ...base(order) }] };
    }

    const open = await lockOrder(tx, found.id);
    if (!OPEN_STATUSES.includes(open.status) || !driveMayAdd(open)) throw conflict("drive_order_locked", "The order is already made or paid");
    const items = await loadItems(tx, open.id);
    const pendingRounds = new Set(items.filter((i) => i.status === "pending").map((i) => i.addedRound));
    if (pendingRounds.size >= MAX_PENDING_ROUNDS) throw conflict("too_many_pending_rounds", "Please wait for your previous order to be confirmed");
    const round = Math.max(0, ...items.map((i) => i.addedRound)) + 1;
    await insertLines(tx, open.id, lines, round, "pending");
    const patch: Partial<Order> = { ...(note ? { note: open.note ? `${open.note}\n${note}` : note } : {}), ...(carInfo ? { carInfo } : {}), ...(guestName && !open.guestName ? { guestName } : {}) };
    const order = await recalc(tx, open, patch);
    return { result: { orderId: order.id, number: order.number, driveNumber: order.driveNumber!, round, created: false }, events: [updated(order, "round_added", round)] };
  });
}

export type DriveView = Omit<TableView, "table"> & { table: null; /** The drive-thru takes orders now. */ open: boolean; mayAdd: boolean };

// --- order ahead (pickup) ------------------------------------------------------------------------

export const MAX_PICKUP_PENDING = 30;

async function resolvePickup(tx: Tx, token: string) {
  const [branch] = token ? await tx.select().from(branches).where(eq(branches.pickupToken, token)) : [];
  if (!branch || !branch.active || branch.kind !== "store") throw notFound("pickup");
  return branch;
}

async function findOpenPickupOrder(tx: Tx | typeof db, branchId: number, guest: string): Promise<Order | undefined> {
  const [row] = await tx
    .select({ order: orders })
    .from(orders)
    .innerJoin(driveGuests, eq(driveGuests.orderId, orders.id))
    .where(and(eq(driveGuests.guestKey, guest), eq(orders.branchId, branchId), eq(orders.type, "pickup"), inArray(orders.status, OPEN_STATUSES), DRIVE_RECENT))
    .orderBy(desc(orders.createdAt))
    .limit(1);
  return row?.order;
}

export type PickupOrderInput = { token: string; guest: string; items: LineInput[]; note?: string | null; guestName: string };
export type PickupOrderResult = { orderId: string; number: number; round: number; created: boolean };

/**
 * A phone orders ahead from the branch's pickup link: a new order (waits for the counter cashier to
 * accept it), or a round added to this phone's open one while nothing is made or paid yet. Only while
 * a counter till is open at the branch. The guest pays at the counter when collecting.
 */
export async function placePickupOrder(input: PickupOrderInput): Promise<PickupOrderResult> {
  return run<PickupOrderResult>(async (tx) => {
    const branch = await resolvePickup(tx, input.token);
    if (!branch.pickupActive || !(await counterTillOpen(branch.id, tx))) throw conflict("pickup_closed", "Ordering ahead is closed right now");
    const lines = await priceLines(input.items, { branchId: branch.id, tx });
    const note = cleanNote(input.note);
    const guestName = cleanGuestName(input.guestName);
    if (!guestName) throw invalid("name_required", "Tell us your name");
    await tx.execute(sql`select pg_advisory_xact_lock(7303, hashtext(${input.guest}))`);
    const found = await findOpenPickupOrder(tx, branch.id, input.guest);
    if (!found) {
      const waiting = await tx.$count(orders, and(eq(orders.branchId, branch.id), eq(orders.type, "pickup"), eq(orders.status, "pending"), DRIVE_RECENT));
      if (waiting >= MAX_PICKUP_PENDING) throw conflict("pickup_busy", "Too many orders are waiting");
      const day = businessDate();
      const number = await nextOrderNumber(tx, branch.id, day);
      const [created] = await tx
        .insert(orders)
        .values({ branchId: branch.id, number, guestName, businessDate: day, source: "qr", type: "pickup", note, status: "pending" })
        .returning();
      await tx.insert(driveGuests).values({ orderId: created.id, guestKey: input.guest });
      await insertLines(tx, created.id, lines, 1, "pending");
      const order = await recalc(tx, created);
      return { result: { orderId: order.id, number: order.number, round: 1, created: true }, events: [{ type: "order.created", ...base(order) }] };
    }
    const open = await lockOrder(tx, found.id);
    if (!OPEN_STATUSES.includes(open.status) || !driveMayAdd(open)) throw conflict("pickup_order_locked", "The order is already made or paid");
    const items = await loadItems(tx, open.id);
    const pendingRounds = new Set(items.filter((i) => i.status === "pending").map((i) => i.addedRound));
    if (pendingRounds.size >= MAX_PENDING_ROUNDS) throw conflict("too_many_pending_rounds", "Please wait for your previous order to be confirmed");
    const round = Math.max(0, ...items.map((i) => i.addedRound)) + 1;
    await insertLines(tx, open.id, lines, round, "pending");
    const order = await recalc(tx, open, note ? { note: open.note ? `${open.note}\n${note}` : note } : {});
    return { result: { orderId: order.id, number: order.number, round, created: false }, events: [updated(order, "round_added", round)] };
  });
}

export type PickupView = DriveView;

/** What a phone ordering ahead sees: the branch, whether it takes orders now, and this phone's own open order. */
export async function getPickupView(token: string, guest: string | null): Promise<PickupView> {
  const branch = await db.transaction((tx) => resolvePickup(tx, token));
  const open = guest ? await findOpenPickupOrder(db, branch.id, guest) : undefined;
  return {
    table: null,
    branch: { id: branch.id, slug: branch.slug, nameAr: branch.nameAr, nameEn: branch.nameEn },
    open: branch.pickupActive && (await counterTillOpen(branch.id)),
    order: open ? await guestOrder(open, null) : null,
    mayAdd: !open || driveMayAdd(open),
    openCalls: [],
    busy: false,
  };
}

/** What a phone at the drive-thru sees: the branch, whether it is open, and this phone's own open order. */
export async function getDriveView(token: string, guest: string | null): Promise<DriveView> {
  const branch = await db.transaction((tx) => resolveDrive(tx, token));
  const open = guest ? await findOpenDriveOrder(db, branch.id, guest) : undefined;
  return {
    table: null,
    branch: { id: branch.id, slug: branch.slug, nameAr: branch.nameAr, nameEn: branch.nameEn },
    open: branch.driveActive && branch.driveOpen && (await driveTillOpen(branch.id)),
    order: open ? await guestOrder(open, null) : null,
    mayAdd: !open || driveMayAdd(open),
    openCalls: [],
    busy: false,
  };
}

/** Is this order the phone's own? (live stream of a guest) */
export async function isDriveGuest(orderId: string, guest: string): Promise<boolean> {
  return (await db.$count(driveGuests, and(eq(driveGuests.orderId, orderId), eq(driveGuests.guestKey, guest)))) > 0;
}

/**
 * Staff clears a table after the guests leave: the open order is closed (or cancelled when nothing
 * is left on it), open calls are marked done, and the table is free for the next phone to claim.
 * Refuses while something on the order is still unpaid (table_unpaid, with the order number).
 */
export async function clearTable(actor: Actor, tableId: number): Promise<{ ok: true }> {
  assertRole(actor, STAFF_ROLES);
  return run(async (tx) => {
    // Same lock order as ordering and paying: the table's turn, then its orders, then its row.
    await tx.execute(sql`select pg_advisory_xact_lock(7302, ${tableId}::int)`);
    const [table] = await tx.select().from(tables).where(eq(tables.id, tableId));
    if (!table) throw notFound("table", { tableId });
    assertBranch(actor, table.branchId);
    const events: BusEvent[] = [];

    const open = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.tableId, table.id), inArray(orders.status, OPEN_STATUSES)))
      .orderBy(asc(orders.createdAt))
      .for("update");
    for (const order of open) {
      const live = (await loadItems(tx, order.id)).filter((i) => i.status !== "void");
      if (live.some((i) => i.status === "pending")) throw conflict("round_pending", "A round is still waiting to be accepted or rejected", { number: order.number });
      if (live.length && amountDue(order) > 0) throw conflict("table_unpaid", "The order on this table is not paid yet", { number: order.number });
      await setPrepared(tx, order.id, actor); // the guests left
      const next = await recalc(tx, order, { status: live.length ? "closed" : "cancelled", closedAt: new Date() });
      events.push(updated(next, "status"));
    }

    const calls = await tx
      .update(waiterCalls)
      .set({ status: "done", doneAt: new Date(), doneBy: actor.staffId })
      .where(and(eq(waiterCalls.tableId, table.id), eq(waiterCalls.status, "open")))
      .returning();
    for (const c of calls) events.push({ type: "call.done", branchId: table.branchId, tableId: table.id, callId: c.id, kind: c.kind });

    await tx.update(tables).set({ sessionId: null, sessionStartedAt: null }).where(eq(tables.id, table.id));
    events.push({ type: "table.updated", branchId: table.branchId, tableId: table.id, reason: "cleared" });
    return { result: { ok: true as const }, events };
  });
}

// ---------------------------------------------------------------------------
// day end

export type ExpiredOrders = { closed: number; cancelled: number; left: number };

/**
 * Orders from an earlier business day that are still open (the day ends at 04:00) clear themselves
 * so the waiter and POS screens start the day clean:
 *   - rounds nobody accepted are dropped (nothing was made or deducted);
 *   - fully paid orders close;
 *   - unpaid ones are cancelled: what wasn't made goes back to stock, what was made is waste, and
 *     it is logged as a void ("day_end_unpaid") so the manager sees it on the day report;
 *   - partly paid ones stay open for a manager (money was taken, someone has to decide).
 * Their tables are freed and open calls answered. Safe to run any time.
 */
export async function expireOldOrders(today = businessDate()): Promise<ExpiredOrders> {
  const old = await db.select({ id: orders.id }).from(orders).where(and(inArray(orders.status, OPEN_STATUSES), sql`${orders.businessDate} < ${today}::date`));
  const out: ExpiredOrders = { closed: 0, cancelled: 0, left: 0 };
  for (const { id } of old) {
    const r = await run(async (tx) => {
      const order = await lockOrder(tx, id);
      if (!OPEN_STATUSES.includes(order.status)) return { result: "left" as const, events: [] };
      const now = new Date();
      await tx.update(orderItems).set({ status: "void", voidReason: "expired" }).where(and(eq(orderItems.orderId, id), eq(orderItems.status, "pending")));
      const live = (await loadItems(tx, id)).filter((i) => i.status !== "void");
      const fresh = await recalc(tx, order);
      const net = fresh.paidTotal - fresh.refundedTotal;
      let next: Order;
      let stock: StockTouch | null = null;
      let kind: "closed" | "cancelled" | "left";
      if (live.length && amountDue(fresh) === 0 && net > 0) {
        next = await recalc(tx, fresh, { status: "closed", closedAt: now });
        kind = "closed";
      } else if (net > 0) {
        return { result: "left" as const, events: fresh.total !== order.total ? [updated(fresh, "item_void")] : [] };
      } else {
        const made = live.filter((i) => i.status === "accepted" && i.preparedAt).map((i) => i.id);
        const notMade = live.filter((i) => i.status === "accepted" && !i.preparedAt).map((i) => i.id);
        if (live.length) await tx.update(orderItems).set({ status: "void", voidReason: "day_end_unpaid" }).where(inArray(orderItems.id, live.map((i) => i.id)));
        stock = mergeTouch(await reverseSaleItems(tx, { branchId: order.branchId, orderItemIds: notMade }), await wasteMadeItems(tx, { branchId: order.branchId, orderItemIds: made }));
        if (fresh.total > 0) await tx.insert(posApprovals).values({ branchId: order.branchId, action: "void", orderId: id, managerId: null, staffId: null, amount: fresh.total, details: { cancelled: true, dayEnd: true, reason: "day_end_unpaid", made: made.length } });
        next = await recalc(tx, fresh, { status: "cancelled", closedAt: now });
        kind = "cancelled";
      }
      const events: BusEvent[] = [updated(next, "status")];
      if (order.tableId !== null) {
        const [still] = await tx.select({ id: orders.id }).from(orders).where(and(eq(orders.tableId, order.tableId), inArray(orders.status, OPEN_STATUSES))).limit(1);
        if (!still) {
          await tx.update(tables).set({ sessionId: null, sessionStartedAt: null }).where(eq(tables.id, order.tableId));
          const calls = await tx.update(waiterCalls).set({ status: "done", doneAt: now }).where(and(eq(waiterCalls.tableId, order.tableId), eq(waiterCalls.status, "open"))).returning();
          for (const c of calls) events.push({ type: "call.done", branchId: order.branchId, tableId: order.tableId, callId: c.id, kind: c.kind });
          events.push({ type: "table.updated", branchId: order.branchId, tableId: order.tableId, reason: "cleared" });
        }
      }
      return { result: kind, events, stock };
    });
    out[r] += 1;
  }
  return out;
}

// ---------------------------------------------------------------------------
// staff: QR rounds

/** Waiter/cashier accepts a pending round: items -> accepted (sent to kitchen); a pending order -> accepted. */
export async function acceptRound(actor: Actor, orderId: string, round: number): Promise<Order> {
  assertRole(actor, STAFF_ROLES);
  return run(async (tx) => {
    const order = await lockOrder(tx, orderId);
    assertBranch(actor, order.branchId);
    await assertTill(tx, actor, order);
    const touched = await tx
      .update(orderItems)
      .set({ status: "accepted", acceptedAt: new Date(), acceptedBy: actor.staffId })
      .where(and(eq(orderItems.orderId, orderId), eq(orderItems.addedRound, round), eq(orderItems.status, "pending")))
      .returning({ id: orderItems.id });
    if (touched.length === 0) throw conflict("round_not_pending", "This round has no pending items", { round });
    // Accepted into preparation: deduct the recipes from the branch's stock (idempotent, never fails the sale).
    const stock = await deductSaleItems(tx, { branchId: order.branchId, orderItemIds: touched.map((i) => i.id), staffId: actor.staffId });
    // New items go back to the kitchen even if earlier ones were ready/served.
    const status: OrderStatus = order.status === "cancelled" || order.status === "closed" ? order.status : "accepted";
    const next = await recalc(tx, order, { status });
    return { result: next, events: [updated(next, "round_accepted", round)], stock };
  });
}

/** Rejects a pending round: its items are voided. Rejecting the only round cancels the order. */
export async function rejectRound(actor: Actor, orderId: string, round: number, reason?: string | null): Promise<Order> {
  assertRole(actor, STAFF_ROLES);
  return run(async (tx) => {
    const order = await lockOrder(tx, orderId);
    assertBranch(actor, order.branchId);
    await assertTill(tx, actor, order);
    const touched = await tx
      .update(orderItems)
      .set({ status: "void", voidReason: reason?.trim() || "rejected" })
      .where(and(eq(orderItems.orderId, orderId), eq(orderItems.addedRound, round), eq(orderItems.status, "pending")))
      .returning({ id: orderItems.id });
    if (touched.length === 0) throw conflict("round_not_pending", "This round has no pending items", { round });
    const items = await loadItems(tx, orderId);
    const anyLive = items.some((i) => i.status !== "void");
    const patch: Partial<Order> = !anyLive && order.paidTotal === 0 ? { status: "cancelled", closedAt: new Date() } : {};
    const next = await recalc(tx, order, patch);
    return { result: next, events: [updated(next, "round_rejected", round)] };
  });
}

// ---------------------------------------------------------------------------
// staff: POS orders

export type PosOrderInput = {
  type: OrderType;
  tableId?: number | null;
  items: LineInput[];
  note?: string | null;
  /** type "delivery": the app it came from and the app's order number (both required). */
  deliveryApp?: DeliveryApp | null;
  externalRef?: string | null;
};

/**
 * Cashier creates an order. Items are accepted (sent to kitchen) immediately. Emits order.created.
 * `id` (the till's request id) makes it safe to send again: the order already made under that id
 * comes back unchanged. The offline till uses the same id, so a sale whose reply got lost on the
 * way is paid on that order instead of being recorded twice (insertOfflineSale).
 */
export async function createPosOrder(actor: Actor, input: PosOrderInput & { branchId?: number; id?: string }): Promise<Order> {
  assertRole(actor, CASH_ROLES);
  const branchId = actor.branchId ?? input.branchId;
  if (!branchId) throw invalid("branch_required", "Choose a branch");
  const drive = input.type === "drive_thru";
  return run(async (tx) => {
    if (input.id) {
      await tx.execute(sql`select pg_advisory_xact_lock(7303, hashtext(${input.id}))`);
      const [made] = await tx.select().from(orders).where(eq(orders.id, input.id));
      if (made) {
        if (made.createdBy !== actor.staffId || made.branchId !== branchId) throw conflict("order_id_taken", "This order id belongs to another order");
        return { result: made, events: [] };
      }
    }
    if (drive) {
      const [branch] = await tx.select().from(branches).where(eq(branches.id, branchId));
      if (!branch?.driveActive) throw invalid("drive_off", "This branch has no drive-thru");
      if (input.tableId != null) throw invalid("invalid_input", "A drive-thru order has no table");
    }
    await assertTill(tx, actor, { type: input.type });
    const app = input.type === "delivery" ? await checkDeliveryApp(tx, branchId, input) : null;
    if (input.type !== "delivery" && (input.deliveryApp || input.externalRef)) throw invalid("invalid_input", "Only a delivery order has a delivery app");
    if (input.type === "dine_in" && input.tableId == null) {
      // A branch that set up its tables seats every dine-in order at one, so the waiter and the floor plan see it.
      const [any] = await tx.select({ id: tables.id }).from(tables).where(and(eq(tables.branchId, branchId), eq(tables.active, true))).limit(1);
      if (any) throw invalid("table_required", "Choose a table for a dine-in order");
    }
    if (input.tableId != null) {
      const [table] = await tx.select().from(tables).where(eq(tables.id, input.tableId));
      if (!table || table.branchId !== branchId || !table.active) throw notFound("table");
      // One open order per table: a second one would hide the first from the waiter.
      await tx.execute(sql`select pg_advisory_xact_lock(7302, ${table.id})`);
      const other = await findOpenTableOrder(tx, table.id);
      if (other) throw conflict("table_has_order", "This table already has an open order", { orderId: other.id, number: other.number });
    }
    const lines = await priceLines(input.items, { branchId, tx });
    const day = businessDate();
    const number = await nextOrderNumber(tx, branchId, day);
    const [created] = await tx
      .insert(orders)
      .values({
        ...(input.id ? { id: input.id } : {}),
        branchId,
        number,
        driveNumber: drive ? await nextDriveNumber(tx, branchId, day) : null,
        deliveryApp: app?.app ?? null,
        externalRef: app?.ref ?? null,
        businessDate: day,
        source: "pos" satisfies OrderSource,
        type: input.type,
        tableId: input.tableId ?? null,
        note: cleanNote(input.note),
        status: "accepted",
        createdBy: actor.staffId,
      })
      .returning();
    const itemIds = await insertLines(tx, created.id, lines, 1, "accepted", actor.staffId);
    const stock = await deductSaleItems(tx, { branchId, orderItemIds: itemIds, staffId: actor.staffId });
    const order = await recalc(tx, created);
    return { result: order, events: [{ type: "order.created", ...base(order) }], stock };
  });
}

/** Adds items to an open order as a new, already-accepted round (POS / waiter adding on behalf of the table). */
export async function addItems(actor: Actor, orderId: string, items: LineInput[]): Promise<Order> {
  assertRole(actor, STAFF_ROLES);
  return run(async (tx) => {
    const order = await lockOrder(tx, orderId);
    assertBranch(actor, order.branchId);
    await assertTill(tx, actor, order);
    if (!OPEN_STATUSES.includes(order.status)) throw conflict("order_not_open", "Order is closed or cancelled");
    const lines = await priceLines(items, { branchId: order.branchId, tx });
    const existing = await loadItems(tx, orderId);
    const round = Math.max(0, ...existing.map((i) => i.addedRound)) + 1;
    const itemIds = await insertLines(tx, orderId, lines, round, "accepted", actor.staffId);
    const stock = await deductSaleItems(tx, { branchId: order.branchId, orderItemIds: itemIds, staffId: actor.staffId });
    const next = await recalc(tx, order, { status: "accepted" });
    return { result: next, events: [updated(next, "items_added", round)], stock };
  });
}

// ---------------------------------------------------------------------------
// staff: status, void, discount

/**
 * Manual status change (ready / served / closed / cancelled, see TRANSITIONS).
 * closed requires the order to be paid (or zero). cancelled requires nothing to be collected
 * (refund first) and voids the remaining items.
 */
export async function setStatus(actor: Actor, orderId: string, status: OrderStatus, opts: { approval?: string | null } = {}): Promise<Order> {
  assertRole(actor, STAFF_ROLES);
  return run(async (tx) => {
    const order = await lockOrder(tx, orderId);
    assertBranch(actor, order.branchId);
    await assertTill(tx, actor, order);
    if (order.status === status) return { result: order, events: [] };
    if (!TRANSITIONS[order.status].includes(status)) {
      throw conflict("invalid_transition", `Cannot change ${order.status} to ${status}`, { from: order.status, to: status });
    }
    // The barista says it's made; the waiter serves only what is made (every branch).
    if (actor.role === "waiter" && (status === "ready" || status === "served")) {
      if (status === "ready") throw new AppError("barista_marks_ready", 403, "The barista marks the order ready");
      const unmade = await tx.$count(orderItems, and(eq(orderItems.orderId, orderId), eq(orderItems.status, "accepted"), isNull(orderItems.preparedAt)));
      if (unmade > 0) throw conflict("not_ready_yet", "The barista hasn't marked it ready yet");
    }
    const patch: Partial<Order> = { status };
    let stock: StockTouch | null = null;
    if (status === "accepted") {
      const accepted = await tx
        .update(orderItems)
        .set({ status: "accepted", acceptedAt: new Date(), acceptedBy: actor.staffId })
        .where(and(eq(orderItems.orderId, orderId), eq(orderItems.status, "pending")))
        .returning({ id: orderItems.id });
      stock = await deductSaleItems(tx, { branchId: order.branchId, orderItemIds: accepted.map((i) => i.id), staffId: actor.staffId });
    }
    if (status === "closed") {
      const live = (await loadItems(tx, orderId)).filter((i) => i.status !== "void");
      if (live.some((i) => i.status === "pending")) throw conflict("round_pending", "A round is still waiting to be accepted or rejected");
      if (amountDue(order) > 0) throw conflict("order_not_paid", "Order must be paid before closing");
      patch.closedAt = new Date();
    }
    if (status === "cancelled") {
      if (order.paidTotal - order.refundedTotal > 0) throw conflict("refund_first", "Refund the payments before cancelling");
      // Same rule as voiding one item: a waiter can't take back what was already accepted.
      if (actor.role === "waiter") {
        const [made] = await tx.select({ id: orderItems.id }).from(orderItems).where(and(eq(orderItems.orderId, orderId), eq(orderItems.status, "accepted"))).limit(1);
        if (made) throw new AppError("role_not_allowed", 403, "Ask a cashier or manager to cancel an accepted order");
      }
      // A cashier cancelling accepted items needs a manager's PIN, like voiding one (a drive-thru car that never came doesn't).
      const [taken] = await tx.select({ id: orderItems.id }).from(orderItems).where(and(eq(orderItems.orderId, orderId), eq(orderItems.status, "accepted"))).limit(1);
      const approval = taken && order.type !== "drive_thru" && actor.role === "cashier" ? await voidApproval(actor, order.branchId, opts.approval) : null;
      const voided = await tx
        .update(orderItems)
        .set({ status: "void", voidReason: "order_cancelled" })
        .where(and(eq(orderItems.orderId, orderId), sql`${orderItems.status} <> 'void'`))
        .returning({ id: orderItems.id, preparedAt: orderItems.preparedAt });
      // Not made yet: back on the shelf. Made: waste.
      const made = voided.filter((i) => i.preparedAt).map((i) => i.id);
      const notMade = voided.filter((i) => !i.preparedAt).map((i) => i.id);
      stock = mergeTouch(await reverseSaleItems(tx, { branchId: order.branchId, orderItemIds: notMade, staffId: actor.staffId }), await wasteMadeItems(tx, { branchId: order.branchId, orderItemIds: made, staffId: actor.staffId }));
      if (order.status !== "pending" && order.total > 0) await logVoid(tx, actor, order, order.total, { cancelled: true, made: made.length }, approval);
      patch.closedAt = new Date();
    }
    // Ready or served: nothing on it is left to make. (Paid is not made: someone may pay first.)
    // A drive-thru order that is closed was handed over.
    if (status === "ready" || status === "served" || (status === "closed" && order.type === "drive_thru")) await setPrepared(tx, orderId, actor);
    // Brought to the guest: served at the table, or handed over at the window.
    if (status === "served" || (status === "closed" && order.type === "drive_thru")) patch.servedBy = actor.staffId;
    // Paid before it was brought: serving it finishes it (same as paying after it was served).
    if (status === "served" && order.paidTotal > 0 && amountDue(order) === 0) {
      const waiting = await tx.$count(orderItems, and(eq(orderItems.orderId, orderId), eq(orderItems.status, "pending")));
      if (waiting === 0) {
        patch.status = "closed";
        patch.closedAt = new Date();
      }
    }
    const next = await recalc(tx, order, patch);
    return { result: next, events: [updated(next, "status")], stock };
  });
}

async function setPrepared(tx: Tx, orderId: string, actor: Actor) {
  await tx
    .update(orderItems)
    .set({ preparedAt: new Date(), preparedBy: actor.staffId })
    .where(and(eq(orderItems.orderId, orderId), eq(orderItems.status, "accepted"), isNull(orderItems.preparedAt)));
}

/**
 * The barista made some items of an order (or takes that back). When the last one is made an open
 * order becomes ready: the guest and the waiter see it at once. A paid takeaway is closed already;
 * it just leaves the screen and the cashier is told. Emits order.updated{reason:"prepared"}.
 */
export async function markPrepared(actor: Actor, orderId: string, itemIds: number[], done: boolean): Promise<{ ready: boolean }> {
  assertRole(actor, [...STAFF_ROLES, "barista"]);
  return run(async (tx) => {
    const order = await lockOrder(tx, orderId);
    assertBranch(actor, order.branchId);
    await assertTill(tx, actor, order);
    if (order.status === "cancelled" || order.status === "pending") throw conflict("order_not_open", "Nothing to make on this order");
    const touched = await tx
      .update(orderItems)
      .set(done ? { preparedAt: new Date(), preparedBy: actor.staffId } : { preparedAt: null, preparedBy: null })
      .where(and(eq(orderItems.orderId, orderId), inArray(orderItems.id, itemIds), eq(orderItems.status, "accepted"), done ? isNull(orderItems.preparedAt) : sql`${orderItems.preparedAt} is not null`))
      .returning({ id: orderItems.id });
    const left = await tx.$count(orderItems, and(eq(orderItems.orderId, orderId), eq(orderItems.status, "accepted"), isNull(orderItems.preparedAt)));
    let next = order;
    if (touched.length) {
      // Served stays served: taking one item back doesn't return a finished table to the queue's start.
      if (done && left === 0 && order.status === "accepted") next = await recalc(tx, order, { status: "ready" });
      else if (!done && order.status === "ready") next = await recalc(tx, order, { status: "accepted" });
    }
    return { result: { ready: left === 0 }, events: touched.length ? [{ ...updated(next, "prepared"), allMade: done && left === 0 } as BusEvent] : [] };
  });
}

/**
 * Voids one item. Waiters may only void items that are still pending; cashier/manager/owner
 * may void accepted items too. Paid items must be refunded instead.
 */
export async function voidItem(actor: Actor, orderId: string, itemId: number, reason?: string | null, opts: { approval?: string | null; internal?: boolean } = {}): Promise<Order> {
  assertRole(actor, STAFF_ROLES);
  return run(async (tx) => {
    const order = await lockOrder(tx, orderId);
    assertBranch(actor, order.branchId);
    await assertTill(tx, actor, order);
    if (!OPEN_STATUSES.includes(order.status)) throw conflict("order_not_open", "Order is closed or cancelled");
    const [item] = await tx.select().from(orderItems).where(and(eq(orderItems.id, itemId), eq(orderItems.orderId, orderId)));
    if (!item) throw notFound("item", { itemId });
    if (item.status === "void") throw conflict("item_void", "Item is already void");
    if (item.paid) throw conflict("item_paid", "Item is paid; refund it instead");
    if (item.status === "accepted" && actor.role === "waiter") throw new AppError("role_not_allowed", 403, "Ask a cashier or manager to void this item");
    // Taking back an accepted item needs a manager (their PIN at the till, or a manager doing it).
    const approval = item.status === "accepted" && !opts.internal ? await voidApproval(actor, order.branchId, opts.approval) : null;
    await tx.update(orderItems).set({ status: "void", voidReason: reason?.trim() || "void" }).where(eq(orderItems.id, itemId));
    if (item.status === "accepted") await logVoid(tx, actor, order, item.total, { itemId, name: item.nameAr, qty: item.qty, reason: reason?.trim() || null, made: !!item.preparedAt }, approval);
    // Not made yet: its ingredients go back (sale_reversal). Made: they're waste. Refunds don't restock.
    const stock = item.status !== "accepted" ? null : item.preparedAt ? await wasteMadeItems(tx, { branchId: order.branchId, orderItemIds: [itemId], staffId: actor.staffId }) : await reverseSaleItems(tx, { branchId: order.branchId, orderItemIds: [itemId], staffId: actor.staffId });
    const next = await recalc(tx, order);
    if (next.total < next.paidTotal - next.refundedTotal) throw conflict("would_overpay", "Voiding this would leave the order overpaid; refund instead");
    return { result: next, events: [updated(next, "item_void")], stock };
  });
}

/** Keeps a trace of accepted items taken off an order without a refund (who, what, how much, which manager allowed it). */
async function logVoid(tx: Tx, actor: Actor, order: Order, amount: number, details: Record<string, unknown>, approval: Approval | null = null) {
  if (approval?.jti) return logApproval({ approval, actor, orderId: order.id, amount, details }, tx);
  await tx.insert(posApprovals).values({ branchId: order.branchId, action: "void", orderId: order.id, managerId: actor.role === "manager" || actor.role === "owner" ? actor.staffId : null, staffId: actor.staffId, amount, details });
}

/** A cashier taking back accepted items needs a manager's PIN (one PIN, one void); managers don't. */
async function voidApproval(actor: Actor, branchId: number, token?: string | null): Promise<Approval | null> {
  if (MANAGER_ROLES.includes(actor.role)) return null;
  const approval = await requireApproval(actor, "void", branchId, token);
  spendApproval(approval);
  return approval;
}

export type DiscountRules = { lines: (DiscountRule & { itemId: number })[]; order: DiscountRule | null };

/** Stores the order's discount rules and recomputes it. Approval is the caller's job (pos-orders.ts). */
export async function setDiscountRules(actor: Actor, orderId: string, rules: DiscountRules, approvedBy: number | null): Promise<Order> {
  assertRole(actor, CASH_ROLES);
  return run(async (tx) => {
    const order = await lockOrder(tx, orderId);
    assertBranch(actor, order.branchId);
    await assertTill(tx, actor, order);
    if (!OPEN_STATUSES.includes(order.status)) throw conflict("order_not_open", "Order is closed or cancelled");
    const live = new Set((await loadItems(tx, orderId)).filter((i) => i.status !== "void").map((i) => i.id));
    for (const l of rules.lines) if (!live.has(l.itemId)) throw invalid("invalid_discount", "Discounted item is not in the order", { itemId: l.itemId });
    let patch: Partial<Order> = {};
    if (rules.lines.length === 0 && !rules.order) {
      await tx.delete(posOrderDiscounts).where(eq(posOrderDiscounts.orderId, orderId));
      patch = { discount: 0 };
    } else {
      const values = { orderId, lines: rules.lines.map((l) => ({ itemId: l.itemId, kind: l.kind, value: l.value, amount: 0 })), orderDiscount: rules.order ? { kind: rules.order.kind, value: rules.order.value, amount: 0 } : null, approvedBy, updatedAt: new Date() };
      await tx.insert(posOrderDiscounts).values(values).onConflictDoUpdate({ target: posOrderDiscounts.orderId, set: values });
    }
    const next = await recalc(tx, order, patch);
    if (next.total < next.paidTotal - next.refundedTotal) throw conflict("would_overpay", "Discount is larger than what is still due");
    return { result: next, events: [updated(next, "discount")] };
  });
}

// ---------------------------------------------------------------------------
// staff: payments & refunds

/**
 * The drive-thru window and the counter are kept apart, each with its own drawer: the window works
 * drive-thru orders only, the counter everything else. A waiter never touches a drive-thru order.
 * Owners and managers without an open shift (back office) aren't held to it.
 */
/**
 * A delivery-app order: the app must be switched on in Settings, the app's order number given, and
 * the same number not already rung up at this branch in the last two days (typed twice by mistake).
 */
async function checkDeliveryApp(tx: Tx, branchId: number, input: { tableId?: number | null; deliveryApp?: DeliveryApp | null; externalRef?: string | null }) {
  const app = input.deliveryApp;
  const ref = input.externalRef?.trim().replace(/^#/, "");
  if (!app || !ref) throw invalid("app_ref_required", "Choose the app and type its order number");
  if (input.tableId != null) throw invalid("invalid_input", "A delivery order has no table");
  const apps = (await getSettings(tx)).deliveryApps;
  if (!apps[app]?.enabled) throw invalid("app_off", "This delivery app is off in Settings");
  await tx.execute(sql`select pg_advisory_xact_lock(7305, hashtext(${`${branchId}:${app}:${ref}`}))`);
  const [twice] = await tx
    .select({ id: orders.id, number: orders.number })
    .from(orders)
    .where(and(eq(orders.branchId, branchId), eq(orders.deliveryApp, app), eq(orders.externalRef, ref), ne(orders.status, "cancelled"), gt(orders.createdAt, new Date(Date.now() - 2 * 86_400_000))));
  if (twice) throw conflict("app_order_exists", "This app order is already rung up", { orderId: twice.id, number: twice.number });
  return { app, ref };
}

async function assertTill(tx: Tx, actor: Actor, order: Pick<Order, "type">) {
  const drive = order.type === "drive_thru";
  if (actor.role === "waiter" && drive) throw new AppError("role_not_allowed", 403, "Drive-thru orders are the drive-thru cashier's");
  if (!CASH_ROLES.includes(actor.role)) return;
  const [shift] = await tx.select({ kind: shifts.kind }).from(shifts).where(and(eq(shifts.staffId, actor.staffId), isNull(shifts.closedAt)));
  if (!shift) {
    if (drive && actor.role === "cashier") throw conflict("drive_till_only", "Only the drive-thru cashier handles drive-thru orders");
    return;
  }
  if (drive && shift.kind !== "drive") throw conflict("drive_till_only", "Only the drive-thru cashier handles drive-thru orders");
  if (!drive && shift.kind === "drive") throw conflict("counter_till_only", "The drive-thru cashier handles drive-thru orders only");
}

async function requireOpenShift(tx: Tx, actor: Actor, branchId: number) {
  const [shift] = await tx.select().from(shifts).where(and(eq(shifts.staffId, actor.staffId), isNull(shifts.closedAt))).for("share");
  if (!shift) throw conflict("no_open_shift", "Open a shift first");
  if (shift.branchId !== branchId) throw conflict("shift_other_branch", "Your open shift is at another branch");
  return shift;
}

export type PayResult = { order: Order; payment: Payment };

/**
 * Takes a payment: full (no amount), partial (amount) or by item (itemIds). Cash may include
 * `tendered` to compute change. Needs the actor's open shift at the order's branch.
 * `close: true` closes the order when it becomes fully paid. Emits order.paid.
 */
export async function pay(actor: Actor, orderId: string, input: PaymentInput & { close?: boolean }): Promise<PayResult> {
  assertRole(actor, CASH_ROLES);
  return run(async (tx) => {
    const order = await lockOrder(tx, orderId);
    assertBranch(actor, order.branchId);
    await assertTill(tx, actor, order);
    if (order.status === "cancelled") throw conflict("order_cancelled", "Order is cancelled");
    if (order.status === "pending") throw conflict("order_pending", "Accept the order before taking payment");
    const shift = await requireOpenShift(tx, actor, order.branchId);
    const items = await loadItems(tx, orderId);
    // Paying for a round nobody accepted would charge for food that is never made.
    if (items.some((i) => i.status === "pending")) throw conflict("round_pending", "Accept or reject the waiting round first");
    // A delivery-app order is paid to the app (which pays the café later), and only such an order is.
    if ((input.method === "app") !== (order.type === "delivery")) {
      throw invalid("app_payment_mismatch", order.type === "delivery" ? "A delivery-app order is paid through the app" : "Only delivery-app orders are paid through the app");
    }
    const plan = planPayment(order, items, input);

    const [payment] = await tx
      .insert(payments)
      .values({
        orderId,
        shiftId: shift.id,
        staffId: actor.staffId,
        method: input.method,
        amount: plan.amount,
        tendered: plan.tendered,
        change: plan.change,
        itemIds: plan.itemIds,
      })
      .returning();
    if (plan.markPaidItemIds.length) {
      await tx.update(orderItems).set({ paid: true }).where(inArray(orderItems.id, plan.markPaidItemIds));
    }
    const patch: Partial<Order> = { paidTotal: order.paidTotal + plan.amount };
    // Guests at a table still follow their order after paying: it closes when served, or when the
    // waiter clears the table. Takeaway closes right away. A drive-thru order closes when it is handed over.
    const finished = order.type !== "drive_thru" && (order.type === "takeaway" || order.tableId === null || order.status === "served");
    if (input.close && finished && plan.statusAfter === "paid") {
      patch.status = "closed";
      patch.closedAt = new Date();
    }
    const next = await recalc(tx, order, patch);
    return {
      result: { order: next, payment },
      events: [{ type: "order.paid", paymentId: payment.id, amount: payment.amount, ...base(next) }],
    };
  });
}

export type OnlinePayResult = { online: OnlinePayment; order: Order | null; payment: Payment | null };

/**
 * The payment company confirmed a guest's payment from the menu: it is added to the order as an
 * "online" payment (no drawer, no shift), with the tip beside it. Safe to call twice (the second
 * call changes nothing). If the bill shrank meanwhile (the waiter took cash), only what is still owed
 * goes on the order and the rest is kept as `overpaid` for the manager to give back.
 */
export async function recordOnlinePayment(onlineId: string, providerRef: string | null): Promise<OnlinePayResult> {
  return run<OnlinePayResult>(async (tx) => {
    const [row] = await tx.select().from(onlinePayments).where(eq(onlinePayments.id, onlineId)).for("update");
    if (!row) throw notFound("online_payment");
    if (row.status === "paid") return { result: { online: row, order: null, payment: null }, events: [] };
    const order = await lockOrder(tx, row.orderId);
    const now = new Date();
    const due = order.status === "cancelled" ? 0 : amountDue(order);
    const amount = Math.min(row.amount, due);
    if (amount <= 0) {
      const [online] = await tx.update(onlinePayments).set({ status: "paid", providerRef, paidAt: now, overpaid: row.amount }).where(eq(onlinePayments.id, row.id)).returning();
      return { result: { online: online!, order, payment: null }, events: [] };
    }
    const items = await loadItems(tx, order.id);
    const plan = planPayment(order, items, { method: "online", amount });
    const [payment] = await tx
      .insert(payments)
      .values({ orderId: order.id, shiftId: null, staffId: null, method: "online", amount: plan.amount, tendered: plan.amount, change: 0, tip: row.tip, itemIds: null })
      .returning();
    if (plan.markPaidItemIds.length) await tx.update(orderItems).set({ paid: true }).where(inArray(orderItems.id, plan.markPaidItemIds));
    const patch: Partial<Order> = { paidTotal: order.paidTotal + plan.amount };
    // Paid in full after it was served: done (a table that is still eating closes when served, as with the cashier).
    if (plan.statusAfter === "paid" && order.status === "served") {
      patch.status = "closed";
      patch.closedAt = now;
    }
    const next = await recalc(tx, order, patch);
    const [online] = await tx
      .update(onlinePayments)
      .set({ status: "paid", providerRef, paidAt: now, paymentId: payment!.id, overpaid: row.amount - plan.amount })
      .where(eq(onlinePayments.id, row.id))
      .returning();
    return {
      result: { online: online!, order: next, payment: payment! },
      events: [{ type: "order.paid", paymentId: payment!.id, amount: payment!.amount, ...base(next) }],
    };
  });
}

/**
 * What the items are worth after discounts, and the discount left for the rest: a fixed order
 * discount shrinks by the items' share (a percentage shrinks by itself). So handing the items back
 * returns what was paid for them, and the other items keep their price.
 */
async function takeItemsOffDiscount(tx: Tx, order: Order, items: OrderItem[], itemIds: number[]): Promise<{ worth: number; discount?: number }> {
  const live = items.filter((i) => i.status !== "void").map((i) => ({ key: i.id, total: i.total }));
  const gone = new Set(itemIds);
  const rest = live.filter((l) => !gone.has(l.key));
  const [row] = await tx.select().from(posOrderDiscounts).where(eq(posOrderDiscounts.orderId, order.id));
  if (!row) {
    const values = netLineValues(live, new Map(), order.discount);
    const worth = itemIds.reduce((s, id) => s + (values.get(id) ?? 0), 0);
    const left = rest.reduce((s, l) => s + l.total - (values.get(l.key) ?? 0), 0);
    return { worth, discount: left };
  }
  const rules = new Map(row.lines.map((l) => [l.itemId, { kind: l.kind, value: l.value } satisfies DiscountRule]));
  const now = computeDiscounts(live, rules, row.orderDiscount);
  const values = netLineValues(live, new Map(now.lines.map((l) => [l.key, l.amount])), now.orderAmount);
  let orderRule = row.orderDiscount;
  if (orderRule?.kind === "amount") {
    const restAmounts = rest.reduce((s, l) => s + l.total - (now.lines.find((x) => x.key === l.key)?.amount ?? 0) - (values.get(l.key) ?? 0), 0);
    orderRule = restAmounts > 0 ? { ...orderRule, value: restAmounts, amount: restAmounts } : null;
    await tx.update(posOrderDiscounts).set({ orderDiscount: orderRule }).where(eq(posOrderDiscounts.orderId, order.id));
  }
  const after = computeDiscounts(rest, rules, orderRule);
  return { worth: Math.max(0, now.due - after.due) };
}

export type RefundResult = { order: Order; refunds: Refund[] };

/**
 * Refunds paid items (itemIds: they are voided, so the order stays paid) or a plain amount.
 * Money is taken back from `paymentId`, or from the newest payments first. Recorded in the
 * actor's open shift when there is one. Emits order.updated{reason:"refund"}.
 */
export async function refund(actor: Actor, orderId: string, input: RefundInput & { reason?: string | null }): Promise<RefundResult> {
  assertRole(actor, CASH_ROLES);
  return run(async (tx) => {
    const order = await lockOrder(tx, orderId);
    assertBranch(actor, order.branchId);
    await assertTill(tx, actor, order);
    const [shift] = await tx.select().from(shifts).where(and(eq(shifts.staffId, actor.staffId), isNull(shifts.closedAt)));
    const { result } = await refundInside(tx, order, { staffId: actor.staffId, shiftId: shift?.id ?? null }, input);
    return { result, events: [updated(result.order, "refund")] };
  });
}

/**
 * The refund itself, inside a transaction on a locked order: who gives it back, from which drawer
 * (shift) and when (offline refunds keep the time they happened). `clientId` = the offline till's id.
 */
async function refundInside(
  tx: Tx,
  order: Order,
  by: { staffId: number; shiftId: number | null; at?: Date; clientId?: string },
  input: RefundInput & { reason?: string | null },
): Promise<{ result: RefundResult; cash: number }> {
  const items = await loadItems(tx, order.id);
  const pays = await tx.select().from(payments).where(eq(payments.orderId, order.id));
  const prior = await tx.select().from(refunds).where(eq(refunds.orderId, order.id));
  const refundedByPayment = new Map<number, number>();
  for (const r of prior) refundedByPayment.set(r.paymentId, (refundedByPayment.get(r.paymentId) ?? 0) + r.amount);
  const value = input.itemIds?.length ? await takeItemsOffDiscount(tx, order, items, input.itemIds) : undefined;
  const plan = planRefund(
    order,
    items,
    pays.map((p) => ({ id: p.id, amount: p.amount, refunded: refundedByPayment.get(p.id) ?? 0 })),
    input,
    value?.worth,
  );
  const rows = plan.allocations.length === 0 ? [] : await tx
    .insert(refunds)
    .values(
      plan.allocations.map((a, i) => ({
        orderId: order.id,
        paymentId: a.paymentId,
        shiftId: by.shiftId,
        amount: a.amount,
        reason: input.reason?.trim() || null,
        itemIds: i === 0 && plan.voidItemIds.length ? plan.voidItemIds : null,
        staffId: by.staffId,
        ...(by.clientId ? { clientId: by.clientId } : {}),
        ...(by.at ? { createdAt: by.at } : {}),
      })),
    )
    .returning();
  if (plan.voidItemIds.length) {
    await tx.update(orderItems).set({ status: "void", paid: false, voidReason: "refunded" }).where(inArray(orderItems.id, plan.voidItemIds));
  }
  // Part of the money back (no items) lowers what the order is worth, so it isn't owed again.
  // All of it back undoes the payment: the order can be paid again (another way) or cancelled.
  const credit = plan.voidItemIds.length || plan.amount >= order.paidTotal - order.refundedTotal ? {} : { credit: order.credit + plan.amount };
  const next = await recalc(tx, order, { refundedTotal: order.refundedTotal + plan.amount, ...credit, ...(value?.discount !== undefined ? { discount: value.discount } : {}) });
  const cashIds = new Set(pays.filter((p) => p.method === "cash").map((p) => p.id));
  const cash = plan.allocations.filter((a) => cashIds.has(a.paymentId)).reduce((sum, a) => sum + a.amount, 0);
  return { result: { order: next, refunds: rows }, cash };
}

// ---------------------------------------------------------------------------
// reads

/** Full order with items, payments and refunds. Pass an actor to enforce branch scope. */
export async function getOrder(orderId: string, actor?: Actor): Promise<OrderDetail> {
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) throw notFound("order");
  const row = await db.query.orders.findFirst({
    where: eq(orders.id, orderId),
    with: {
      table: { columns: { label: true } },
      items: { orderBy: (i, { asc }) => [asc(i.addedRound), asc(i.id)] },
      payments: { orderBy: (p, { asc }) => [asc(p.id)] },
      refunds: { orderBy: (r, { asc }) => [asc(r.id)] },
    },
  });
  if (!row) throw notFound("order", { orderId });
  if (actor) assertBranch(actor, row.branchId);
  const { table, ...rest } = row;
  return { ...rest, tableLabel: table?.label ?? null };
}

export type ListOrdersFilter = {
  branchId: number;
  /** "open" = pending/accepted/ready/served. Default: open. */
  status?: OrderStatus[] | "open" | "all";
  source?: OrderSource;
  tableId?: number;
  /** Business date "YYYY-MM-DD". */
  date?: string;
  limit?: number;
};

/** Orders for a branch (newest first) with their items. */
export async function listOrders(filter: ListOrdersFilter): Promise<OrderWithItems[]> {
  const conds = [eq(orders.branchId, filter.branchId)];
  const status = filter.status ?? "open";
  if (status === "open") conds.push(inArray(orders.status, OPEN_STATUSES));
  else if (status !== "all") conds.push(inArray(orders.status, status));
  if (filter.source) conds.push(eq(orders.source, filter.source));
  if (filter.tableId) conds.push(eq(orders.tableId, filter.tableId));
  if (filter.date) conds.push(eq(orders.businessDate, filter.date));
  const rows = await db.query.orders.findMany({
    where: and(...conds),
    orderBy: (o, { desc }) => [desc(o.createdAt)],
    limit: Math.min(filter.limit ?? 100, 1000),
    with: {
      table: { columns: { label: true } },
      items: { orderBy: (i, { asc }) => [asc(i.addedRound), asc(i.id)] },
    },
  });
  return rows.map(({ table, ...rest }) => ({ ...rest, tableLabel: table?.label ?? null }));
}

// ---------------------------------------------------------------------------
// offline sales (pos-offline.ts): rung up while the till had no connection, uploaded later

export type OfflineSaleLine = {
  productId: number;
  sizeId: number | null;
  optionIds: number[];
  qty: number;
  note: string | null;
  /** What the till charged, after any offer. */
  unitPrice: number;
  nameAr: string;
  nameEn: string;
  size: SizeSnapshot | null;
  options: OptionSnapshot[];
};

export type OfflineSaleInput = {
  /** The till's id for the sale; becomes the order id, so an upload sent twice is recorded once. */
  clientId: string;
  /** What the receipt showed, e.g. "A-17". */
  localNumber: string;
  soldAt: Date;
  note: string | null;
  lines: OfflineSaleLine[];
  /** Discounts the till applied; line discounts point at lines by position. */
  discounts?: { lines: (DiscountRule & { index: number })[]; order: DiscountRule | null };
  /** Who approved the discounts (checked by pos-offline.ts before this runs). */
  approval?: OfflineApproval;
  payment: { method: "cash" | "card"; tendered?: number };
};

/** The outcome of checking an offline approval (pos-offline.ts checkOfflineApproval). */
export type OfflineApproval = { managerId: number | null; approved: boolean; how: "self" | "token" | "pin" | "none"; nonce?: string };

/** Logs an offline discount or refund in the approval log, flagged when it wasn't approved properly. */
async function logOfflineApproval(tx: Tx, owner: OfflineOwner, action: "discount" | "refund", orderId: string, amount: number, approval: OfflineApproval, details: Record<string, unknown>) {
  await tx.insert(posApprovals).values({
    branchId: owner.branchId,
    action,
    orderId,
    managerId: approval.managerId,
    staffId: owner.staffId,
    amount,
    details: { ...details, offline: true, approved: approval.approved, how: approval.how, ...(approval.nonce ? { nonce: approval.nonce } : {}) },
  });
}

export type OfflineSaleResult = { orderId: string; number: number; duplicate: boolean };

/** Whose sale it is: the cashier, the shift (drawer) it was paid into, and its branch. */
export type OfflineOwner = { staffId: number; shiftId: number; branchId: number };

const isUniqueViolation = (err: unknown): boolean => {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "23505" || e?.cause?.code === "23505";
};

/**
 * Records one offline sale as a paid, closed takeaway order: its time is when it was sold (so it
 * lands on that business day), its payment goes to the shift it was paid into, and its items are
 * already made (they never reach the barista's screen). Prices are the till's: if the menu says
 * otherwise, the line is listed in `offline.priceChanged` for the owner to see. A shift already
 * closed gets the cash added to what it should have held. Idempotent on `clientId`.
 *
 * The till tried the sale online first under the same id. When that order did reach the server
 * (only its reply was lost), it is paid and closed here instead of making a second one.
 */
export async function insertOfflineSale(owner: OfflineOwner, input: OfflineSaleInput): Promise<OfflineSaleResult> {
  if (input.lines.length === 0) throw invalid("empty_order", "Nothing to sell");
  const settled = async (): Promise<OfflineSaleResult | null> => {
    const [row] = await db.select({ id: orders.id, number: orders.number, offline: orders.offline }).from(orders).where(eq(orders.id, input.clientId));
    return row?.offline ? { orderId: row.id, number: row.number, duplicate: true } : null;
  };
  const before = await settled();
  if (before) return before;

  try {
    return await run<OfflineSaleResult>(async (tx) => {
      // Two uploads of the same sale at once (or the online try still running): the second waits here.
      await tx.execute(sql`select pg_advisory_xact_lock(7303, hashtext(${input.clientId}))`);
      const [made] = await tx.select().from(orders).where(eq(orders.id, input.clientId)).for("update");
      if (made?.offline) return { result: { orderId: made.id, number: made.number, duplicate: true }, events: [] };
      if (made && (made.branchId !== owner.branchId || made.createdBy !== owner.staffId || made.source !== "pos")) {
        throw conflict("offline_id_taken", "This sale id belongs to another order");
      }
      if (made?.status === "cancelled") throw conflict("offline_order_cancelled", "The order of this sale was cancelled meanwhile");
      // Already paid at the till once the connection came back: nothing left to record.
      if (made && (made.paidTotal > 0 || made.status === "closed")) return { result: { orderId: made.id, number: made.number, duplicate: true }, events: [] };

      const [shift] = await tx.select().from(shifts).where(eq(shifts.id, owner.shiftId)).for("update");
      if (!shift || shift.staffId !== owner.staffId || shift.branchId !== owner.branchId) throw conflict("offline_shift_mismatch", "The sale's shift doesn't match");
      if (shift.kind === "drive") throw conflict("drive_till_only", "The drive-thru window doesn't ring up counter sales");

      // Never later than now, never outside the shift (a wrong clock on the till).
      const now = new Date();
      let soldAt = input.soldAt;
      if (Number.isNaN(soldAt.getTime()) || soldAt > now) soldAt = now;
      if (soldAt < shift.openedAt) soldAt = shift.openedAt;
      if (shift.closedAt && soldAt > shift.closedAt) soldAt = shift.closedAt;
      const info: OfflineInfo = { number: input.localNumber, soldAt: soldAt.toISOString(), syncedAt: now.toISOString() };

      let order: Order;
      let stock: StockTouch | null = null;
      if (made) {
        // The online try made the order (items already sent and deducted): pay it and close it.
        order = made;
        await tx
          .update(orderItems)
          .set({ paid: true, preparedAt: sql`coalesce(${orderItems.preparedAt}, ${soldAt})` })
          .where(and(eq(orderItems.orderId, made.id), inArray(orderItems.status, ["accepted"])));
        Object.assign(info, { adopted: true });
      } else {
        // Price check against the menu as it was at that time; the till's price stands.
        const menu = await loadPricingProducts(input.lines.map((l) => l.productId), tx);
        const at = ammanNow(soldAt);
        const priceChanged: NonNullable<OfflineInfo["priceChanged"]> = [];
        const lines = input.lines.map((l) => {
          const product = menu.get(l.productId);
          let menuPrice: number | null = null;
          try {
            menuPrice = computeLine(product, { productId: l.productId, sizeId: l.sizeId, optionIds: l.optionIds, qty: l.qty, note: l.note }, owner.branchId, at).unitPrice;
          } catch {
            menuPrice = null; // gone, switched off, or its sizes/options changed since
          }
          if (menuPrice !== l.unitPrice) priceChanged.push({ productId: product ? l.productId : null, nameEn: l.nameEn, sold: l.unitPrice, menu: menuPrice });
          return { ...l, productId: product ? l.productId : null };
        });
        if (priceChanged.length) info.priceChanged = priceChanged;

        const day = businessDate(soldAt);
        const number = await nextOrderNumber(tx, owner.branchId, day);
        const [created] = await tx
          .insert(orders)
          .values({
            id: input.clientId,
            branchId: owner.branchId,
            number,
            businessDate: day,
            source: "pos" satisfies OrderSource,
            type: "takeaway",
            note: cleanNote(input.note),
            status: "accepted",
            createdBy: owner.staffId,
            createdAt: soldAt,
          })
          .returning();
        const rows = await tx
          .insert(orderItems)
          .values(
            lines.map((l) => ({
              orderId: created.id,
              productId: l.productId,
              nameAr: l.nameAr,
              nameEn: l.nameEn,
              size: l.size,
              options: l.options,
              qty: l.qty,
              unitPrice: l.unitPrice,
              total: l.unitPrice * l.qty,
              note: l.note,
              status: "accepted" as const,
              addedRound: 1,
              paid: true,
              acceptedAt: soldAt,
              acceptedBy: owner.staffId,
              preparedAt: soldAt,
              createdAt: soldAt,
            })),
          )
          .returning({ id: orderItems.id, productId: orderItems.productId });
        stock = await deductSaleItems(tx, { branchId: owner.branchId, orderItemIds: rows.filter((r) => r.productId !== null).map((r) => r.id), staffId: owner.staffId });
        const d = input.discounts;
        if (d && (d.lines.length > 0 || d.order)) {
          const ids = rows.map((r) => r.id).sort((a, b) => a - b); // same order as the till's lines
          for (const r of [...d.lines, ...(d.order ? [d.order] : [])]) if (!isValidRule(r)) throw invalid("invalid_discount", "Invalid discount");
          await tx.insert(posOrderDiscounts).values({
            orderId: created.id,
            lines: d.lines.filter((l) => ids[l.index] !== undefined).map((l) => ({ itemId: ids[l.index], kind: l.kind, value: l.value, amount: 0 })),
            orderDiscount: d.order ? { kind: d.order.kind, value: d.order.value, amount: 0 } : null,
            approvedBy: input.approval?.managerId ?? null,
          });
        }
        order = await recalc(tx, created);
        if (order.discount > 0) await logOfflineApproval(tx, owner, "discount", order.id, order.discount, input.approval ?? { managerId: null, approved: false, how: "none" }, { lines: d?.lines ?? [], order: d?.order ?? null });
      }

      const amount = amountDue(order);
      const cash = input.payment.method === "cash";
      const tendered = cash ? Math.max(amount, input.payment.tendered ?? amount) : amount;
      const [payment] = await tx
        .insert(payments)
        .values({ orderId: order.id, shiftId: shift.id, staffId: owner.staffId, method: input.payment.method, amount, tendered, change: tendered - amount, createdAt: soldAt })
        .returning();
      const closed = await recalc(tx, order, { paidTotal: order.paidTotal + amount, status: "closed", closedAt: soldAt, offline: info });
      // The drawer was already counted: the cash it took offline belongs in what it should have held.
      if (shift.closedAt && cash && shift.expectedCash !== null) {
        await tx.update(shifts).set({ expectedCash: shift.expectedCash + amount }).where(eq(shifts.id, shift.id));
      }
      return {
        result: { orderId: closed.id, number: closed.number, duplicate: false },
        events: [{ type: "order.paid", paymentId: payment.id, amount: payment.amount, ...base(closed) } satisfies BusEvent],
        stock,
      };
    });
  } catch (err) {
    // The same sale uploaded twice at the very same moment: the other upload recorded it.
    if (isUniqueViolation(err)) {
      const after = await settled();
      if (after) return after;
    }
    throw err;
  }
}

export type OfflineRefundInput = {
  /** The till's id for the refund: sent again, it is recorded once. */
  clientId: string;
  orderId: string;
  itemIds?: number[];
  /** Items by position, for a sale the till made offline (its items had no ids on the till). */
  lineIndexes?: number[];
  amount?: number;
  reason: string | null;
  at: Date;
  approval: OfflineApproval;
};

export type OfflineRefundResult = { orderId: string; amount: number; duplicate: boolean };

/**
 * Records a refund given while the till was offline: out of the drawer (shift) it was given from,
 * at the time it happened, approved or flagged (see checkOfflineApproval). A shift already closed
 * gets the cash taken off what it should have held. Idempotent on `clientId`.
 */
export async function insertOfflineRefund(owner: OfflineOwner, input: OfflineRefundInput): Promise<OfflineRefundResult> {
  const done = async (q: DbOrTx): Promise<OfflineRefundResult | null> => {
    const rows = await q.select({ orderId: refunds.orderId, amount: refunds.amount }).from(refunds).where(eq(refunds.clientId, input.clientId));
    return rows.length ? { orderId: rows[0].orderId, amount: rows.reduce((sum, r) => sum + r.amount, 0), duplicate: true } : null;
  };
  const before = await done(db);
  if (before) return before;
  return run<OfflineRefundResult>(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7304, hashtext(${input.clientId}))`);
    const dup = await done(tx);
    if (dup) return { result: dup, events: [] };
    const order = await lockOrder(tx, input.orderId);
    if (order.branchId !== owner.branchId) throw forbidden("wrong_branch", "Order belongs to another branch");

    const [shift] = await tx.select().from(shifts).where(eq(shifts.id, owner.shiftId)).for("update");
    if (!shift || shift.staffId !== owner.staffId || shift.branchId !== owner.branchId) throw conflict("offline_shift_mismatch", "The refund's shift doesn't match");
    const now = new Date();
    let at = input.at;
    if (Number.isNaN(at.getTime()) || at > now) at = now;
    if (at < shift.openedAt) at = shift.openedAt;
    if (shift.closedAt && at > shift.closedAt) at = shift.closedAt;

    let itemIds = input.itemIds;
    if (input.lineIndexes?.length) {
      const ids = (await loadItems(tx, order.id)).map((i) => i.id).sort((a, b) => a - b);
      itemIds = input.lineIndexes.map((i) => ids[i]);
      if (itemIds.some((i) => i === undefined)) throw invalid("invalid_input", "Refunded line is not in the order");
    }
    const { result, cash } = await refundInside(tx, order, { staffId: owner.staffId, shiftId: shift.id, at, clientId: input.clientId }, { itemIds, amount: itemIds?.length ? undefined : input.amount, reason: input.reason });
    const amount = result.refunds.reduce((sum, r) => sum + r.amount, 0);
    if (shift.closedAt && cash > 0 && shift.expectedCash !== null) {
      await tx.update(shifts).set({ expectedCash: shift.expectedCash - cash }).where(eq(shifts.id, shift.id));
    }
    await logOfflineApproval(tx, owner, "refund", order.id, amount, input.approval, { itemIds: itemIds ?? null, reason: input.reason });
    return { result: { orderId: order.id, amount, duplicate: false }, events: [updated(result.order, "refund")] };
  });
}
