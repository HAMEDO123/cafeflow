import "server-only";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx } from "@/db";
import { branches, staff, stockBatches, stockItems, stockItemSites, stockOrderLines, stockOrders, type StockOrder } from "@/db/schema";
import { assertBranch, assertRole, type Actor } from "./actor";
import { emitAll } from "./bus";
import { conflict, invalid, notFound } from "./errors";

/**
 * Branch managers order from the central bakery; the bakery sends what was ordered. The owner
 * only follows (sees the orders, never places or sends them).
 */

export const stockOrderSchema = z.object({
  lines: z.array(z.object({ itemId: z.number().int().positive(), qty: z.number().positive().max(10_000_000) })).min(1).max(200),
  note: z.string().trim().max(300).nullable().optional(),
});

export type StockOrderRow = StockOrder & {
  branchAr: string;
  branchEn: string;
  requestedByName: string | null;
  lines: { itemId: number; nameAr: string; nameEn: string; baseUnit: "g" | "ml" | "pcs"; qty: number }[];
};

async function bakerySite(tx: DbOrTx) {
  const [b] = await tx.select().from(branches).where(and(eq(branches.kind, "kitchen"), eq(branches.active, true))).limit(1);
  if (!b) throw notFound("bakery");
  return b;
}

/** What open orders (every branch) already ask of the bakery, per item, in base units. */
export async function reservedAtBakery(tx: DbOrTx, itemIds?: number[]): Promise<Map<number, number>> {
  const rows = await tx
    .select({ itemId: stockOrderLines.itemId, qty: sql<number>`coalesce(sum(${stockOrderLines.qty}), 0)::float8` })
    .from(stockOrderLines)
    .innerJoin(stockOrders, eq(stockOrders.id, stockOrderLines.orderId))
    .where(and(eq(stockOrders.status, "open"), itemIds ? inArray(stockOrderLines.itemId, itemIds) : undefined))
    .groupBy(stockOrderLines.itemId);
  return new Map(rows.map((r) => [r.itemId, Number(r.qty)]));
}

const events = (orderBranchId: number, kitchenId: number, orderId: number, status: StockOrder["status"]) =>
  [orderBranchId, kitchenId].map((branchId) => ({ type: "stock.order" as const, branchId, orderBranchId, orderId, status }));

/** The branch manager orders from the bakery: items the bakery keeps, quantities in base units. */
export async function placeStockOrder(actor: Actor, input: z.infer<typeof stockOrderSchema>): Promise<StockOrder> {
  assertRole(actor, ["manager"]);
  if (actor.branchId === null) throw invalid("branch_required", "Choose a branch");
  const branchId = actor.branchId;
  const result = await db.transaction(async (tx) => {
    const [branch] = await tx.select().from(branches).where(eq(branches.id, branchId));
    if (!branch || branch.kind !== "store") throw invalid("not_a_store", "Orders come from a branch");
    const bakery = await bakerySite(tx);
    const ids = [...new Set(input.lines.map((l) => l.itemId))];
    const kept = await tx.select({ itemId: stockItemSites.itemId }).from(stockItemSites).where(and(eq(stockItemSites.branchId, bakery.id), inArray(stockItemSites.itemId, ids)));
    if (kept.length !== ids.length) throw invalid("not_at_bakery", "Some items aren't kept at the bakery");
    const qty = new Map<number, number>();
    for (const l of input.lines) qty.set(l.itemId, (qty.get(l.itemId) ?? 0) + l.qty);
    // No ordering more than the bakery has right now.
    const have = new Map(
      (await tx.select({ itemId: stockBatches.itemId, qty: sql<number>`coalesce(sum(${stockBatches.qty}), 0)::float8` }).from(stockBatches).where(and(eq(stockBatches.branchId, bakery.id), inArray(stockBatches.itemId, ids))).groupBy(stockBatches.itemId)).map((r) => [r.itemId, Number(r.qty)]),
    );
    // ...less what branches already asked for and the bakery hasn't sent yet.
    const held = await reservedAtBakery(tx, ids);
    for (const [itemId, q] of qty) {
      const free = Math.max(0, (have.get(itemId) ?? 0) - (held.get(itemId) ?? 0));
      if (q > free + 1e-6) throw invalid("more_than_bakery_has", "More than the bakery has", { itemId, have: free });
    }
    const [order] = await tx.insert(stockOrders).values({ branchId, note: input.note?.trim() || null, requestedBy: actor.staffId }).returning();
    await tx.insert(stockOrderLines).values([...qty].map(([itemId, q]) => ({ orderId: order.id, itemId, qty: Math.round(q * 10_000) / 10_000 })));
    return { order, kitchenId: bakery.id };
  });
  emitAll(events(branchId, result.kitchenId, result.order.id, "open"));
  return result.order;
}

/** The manager takes back an order the bakery hasn't sent yet. */
export async function cancelStockOrder(actor: Actor, orderId: number): Promise<StockOrder> {
  assertRole(actor, ["manager"]);
  const [order] = await db.select().from(stockOrders).where(eq(stockOrders.id, orderId));
  if (!order) throw notFound("stock_order");
  assertBranch(actor, order.branchId);
  if (order.status !== "open") throw conflict("stock_order_sent", "The bakery already sent it");
  const [next] = await db.update(stockOrders).set({ status: "cancelled" }).where(and(eq(stockOrders.id, orderId), eq(stockOrders.status, "open"))).returning();
  if (!next) throw conflict("stock_order_sent", "The bakery already sent it");
  emitAll(events(order.branchId, (await bakerySite(db)).id, orderId, "cancelled"));
  return next;
}

/** The bakery can't send a request (nothing left, can't make it today): it says why, the branch sees it. */
export async function declineStockOrder(actor: Actor, orderId: number, reply: string): Promise<StockOrder> {
  assertRole(actor, ["kitchen"]);
  const bakery = await bakerySite(db);
  if (actor.branchId !== bakery.id) throw invalid("not_bakery", "Requests are answered at the central bakery");
  const text = reply.trim();
  if (!text) throw invalid("reply_required", "Say why");
  const [order] = await db.select().from(stockOrders).where(eq(stockOrders.id, orderId));
  if (!order) throw notFound("stock_order");
  if (order.status !== "open") throw conflict("stock_order_sent", "This request was already answered");
  const [next] = await db.update(stockOrders).set({ status: "cancelled", reply: text.slice(0, 300), sentBy: actor.staffId, sentAt: new Date() }).where(and(eq(stockOrders.id, orderId), eq(stockOrders.status, "open"))).returning();
  if (!next) throw conflict("stock_order_sent", "This request was already answered");
  emitAll(events(order.branchId, bakery.id, orderId, "cancelled"));
  return next;
}

/**
 * The bakery sent to a branch. Named orders (a request card) are on their way: all of them, or the
 * send is refused (one was cancelled meanwhile). A send that names none (the Send tab) only fulfils
 * the branch's open orders whose every item is in it.
 */
export async function markOrdersSent(tx: DbOrTx, input: { kitchenId: number; toBranchId: number; transferId: number; staffId: number; orderIds?: number[]; itemIds: number[] }): Promise<number[]> {
  const [from] = await tx.select({ kind: branches.kind }).from(branches).where(eq(branches.id, input.kitchenId));
  if (from?.kind !== "kitchen") return [];
  let ids = input.orderIds?.length ? [...new Set(input.orderIds)] : [];
  if (!ids.length) {
    const open = await tx
      .select({ id: stockOrders.id, itemId: stockOrderLines.itemId })
      .from(stockOrders)
      .innerJoin(stockOrderLines, eq(stockOrderLines.orderId, stockOrders.id))
      .where(and(eq(stockOrders.branchId, input.toBranchId), eq(stockOrders.status, "open")));
    const sent = new Set(input.itemIds);
    const byOrder = new Map<number, number[]>();
    for (const r of open) byOrder.set(r.id, [...(byOrder.get(r.id) ?? []), r.itemId]);
    ids = [...byOrder].filter(([, items]) => items.every((x) => sent.has(x))).map(([id]) => id);
    if (!ids.length) return [];
  }
  const done = await tx
    .update(stockOrders)
    .set({ status: "sent", sentAt: new Date(), sentBy: input.staffId, transferId: input.transferId })
    .where(and(eq(stockOrders.branchId, input.toBranchId), eq(stockOrders.status, "open"), inArray(stockOrders.id, ids)))
    .returning({ id: stockOrders.id });
  if (input.orderIds?.length && done.length < ids.length) throw conflict("stock_order_not_open", "This request was cancelled or already answered");
  return done.map((d) => d.id);
}

/** A cancelled transfer: the orders it fulfilled are open again (the branch still needs them). */
export async function reopenOrdersOf(tx: DbOrTx, transferId: number): Promise<{ id: number; branchId: number }[]> {
  return tx
    .update(stockOrders)
    .set({ status: "open", sentAt: null, sentBy: null, transferId: null })
    .where(and(eq(stockOrders.transferId, transferId), eq(stockOrders.status, "sent")))
    .returning({ id: stockOrders.id, branchId: stockOrders.branchId });
}

/** Orders with their lines: one branch's, or every branch's (the bakery, the owner). */
export async function listStockOrders(filter: { branchId?: number | null; status?: StockOrder["status"] | "all"; limit?: number } = {}): Promise<StockOrderRow[]> {
  const where = and(filter.branchId ? eq(stockOrders.branchId, filter.branchId) : undefined, filter.status && filter.status !== "all" ? eq(stockOrders.status, filter.status) : undefined);
  const rows = await db
    .select({ o: stockOrders, branchAr: branches.nameAr, branchEn: branches.nameEn, requestedByName: staff.name })
    .from(stockOrders)
    .innerJoin(branches, eq(branches.id, stockOrders.branchId))
    .leftJoin(staff, eq(staff.id, stockOrders.requestedBy))
    .where(where)
    .orderBy(desc(stockOrders.createdAt))
    .limit(filter.limit ?? 50);
  const ids = rows.map((r) => r.o.id);
  const lines = ids.length
    ? await db
        .select({ orderId: stockOrderLines.orderId, itemId: stockOrderLines.itemId, qty: stockOrderLines.qty, nameAr: stockItems.nameAr, nameEn: stockItems.nameEn, baseUnit: stockItems.baseUnit })
        .from(stockOrderLines)
        .innerJoin(stockItems, eq(stockItems.id, stockOrderLines.itemId))
        .where(inArray(stockOrderLines.orderId, ids))
    : [];
  return rows.map((r) => ({
    ...r.o,
    branchAr: r.branchAr,
    branchEn: r.branchEn,
    requestedByName: r.requestedByName,
    lines: lines.filter((l) => l.orderId === r.o.id).map(({ orderId: _o, ...l }) => (void _o, { ...l, qty: Number(l.qty), baseUnit: l.baseUnit as "g" | "ml" | "pcs" })),
  }));
}

/** What the bakery has to send, per branch: open orders added up (the Send screen's list). */
export async function openOrderPlan(): Promise<{ branchId: number; lines: { itemId: number; need: number }[] }[]> {
  const open = await listStockOrders({ status: "open", limit: 500 });
  const by = new Map<number, Map<number, number>>();
  for (const o of open) {
    const m = by.get(o.branchId) ?? new Map<number, number>();
    for (const l of o.lines) m.set(l.itemId, (m.get(l.itemId) ?? 0) + l.qty);
    by.set(o.branchId, m);
  }
  return [...by].map(([branchId, m]) => ({ branchId, lines: [...m].map(([itemId, need]) => ({ itemId, need })) }));
}
