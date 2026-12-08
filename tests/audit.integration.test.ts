/**
 * Regression tests for the full-platform audit (2026-11-22): money, tables, approvals, stock and
 * permissions (cafeflow_test).
 */
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, getPool } from "@/db";
import { branches, orders, posApprovals, products, stockBatches, stockItems, staff, storageLocations, tables, type Order } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { saveRecipe, saveStockItem, saveSupplier } from "@/server/stock-admin";
import { createCall } from "@/server/calls";
import { acceptRound, addItems, clearTable, createPosOrder, expireOldOrders, getOrder, pay, placeQrOrder, refund, rejectRound, setDiscountRules, setStatus, voidItem } from "@/server/orders";
import { once } from "@/server/once";
import { issueApproval, requireApproval, spendApproval } from "@/server/pos-approval";
import { checkout } from "@/server/pos-orders";
import { salesBreakdown, salesReport } from "@/server/reports";
import { closeShift, getOpenShift, openShift } from "@/server/shifts";
import { approveCount, receiveStock, receiveTransfer, createTransfer, submitCount } from "@/server/stock-ops";
import { createTables } from "@/server/admin-tables";
import { businessDate } from "@/server/time";
import { netLineValues } from "@/server/pos-math";

let b: number, b2: number;
let cashier: Actor, manager: Actor, waiter: Actor, keeper: Actor, owner: Actor;
let P: { id: number; price: number };
let shiftId: number | null = null;
const code = async (p: Promise<unknown>) => ((await p.then(() => ({ code: "no error" }), (e) => e)) as { code?: string }).code;
const line = (qty = 1) => ({ productId: P.id, qty });
const table = async () => (await createTables({ branchId: b, labels: [`AU-${Math.random().toString(36).slice(2, 8)}`] }))[0];
const due = (o: Pick<Order, "total" | "paidTotal" | "refundedTotal">) => o.total - (o.paidTotal - o.refundedTotal);

beforeAll(async () => {
  const stores = await db.select().from(branches).where(inArray(branches.slug, ["midtown", "downtown"]));
  b = stores.find((x) => x.slug === "midtown")!.id;
  b2 = stores.find((x) => x.slug === "downtown")!.id;
  const people = await db.select().from(staff);
  const id = (role: string) => people.find((p) => p.role === role && p.active)!.id;
  cashier = { staffId: id("cashier"), role: "cashier", branchId: b };
  manager = { staffId: id("manager"), role: "manager", branchId: b };
  waiter = { staffId: id("waiter"), role: "waiter", branchId: b };
  keeper = { staffId: id("waiter"), role: "stock", branchId: b };
  owner = { staffId: id("owner"), role: "owner", branchId: null };
  const [p] = await db.select().from(products).where(eq(products.nameEn, "Cold Brew Bottle"));
  P = { id: p.id, price: p.price };
  if (!(await getOpenShift(cashier.staffId))) shiftId = (await openShift(cashier, { openingCash: 0 })).id;
});
afterAll(async () => {
  if (shiftId) await closeShift(cashier, { shiftId, countedCash: 0 });
  await getPool().end();
});

describe("a round nobody accepted yet", () => {
  it("blocks paying, closing and clearing; rejecting or accepting frees it", async () => {
    const t = await table();
    const first = await placeQrOrder({ token: t.token, items: [line()] });
    await acceptRound(waiter, first.orderId, 1);
    await placeQrOrder({ token: t.token, items: [line(2)], guest: first.session });
    expect(await code(pay(cashier, first.orderId, { method: "cash", close: true }))).toBe("round_pending");
    expect(await code(clearTable(waiter, t.id))).toBe("round_pending");
    await rejectRound(waiter, first.orderId, 2);
    const paid = await pay(cashier, first.orderId, { method: "cash", close: true });
    // still followed at the table until it is cleared
    expect(paid.order).toMatchObject({ paymentStatus: "paid", status: "accepted" });
    await clearTable(waiter, t.id);
    expect((await getOrder(first.orderId)).status).toBe("closed");
  });
});

describe("paid before it was served", () => {
  it("closes when the waiter serves it", async () => {
    const t = await table();
    const first = await placeQrOrder({ token: t.token, items: [line()] });
    await acceptRound(waiter, first.orderId, 1);
    await setStatus(manager, first.orderId, "ready");
    const paid = await pay(cashier, first.orderId, { method: "cash", close: true });
    expect(paid.order).toMatchObject({ paymentStatus: "paid", status: "ready" });
    const served = await setStatus(waiter, first.orderId, "served");
    expect(served.status).toBe("closed");
  });
});

describe("discounts follow the order", () => {
  it("percent is applied again after a void and a new round; the server and the till agree", async () => {
    const o = await createPosOrder(cashier, { type: "takeaway", items: [line(1), line(1)] });
    const items = (await getOrder(o.id)).items;
    const d = await setDiscountRules(cashier, o.id, { lines: [], order: { kind: "percent", value: 50 } }, null);
    expect(d.total).toBe(Math.round(P.price * 2 * 0.5));
    const v = await voidItem(manager, o.id, items[0].id);
    expect(v.total).toBe(P.price - Math.round(P.price * 0.5));
    const more = await addItems(cashier, o.id, [line(2)]);
    expect(more.total).toBe(P.price * 3 - Math.round(P.price * 3 * 0.5));
  });

  it("refunds what was paid, not the price", async () => {
    // A is free (100% line discount): refunding it returns nothing and B keeps its price
    const o = await createPosOrder(cashier, { type: "takeaway", items: [line(1), line(1)] });
    const [a] = (await getOrder(o.id)).items;
    await setDiscountRules(cashier, o.id, { lines: [{ itemId: a.id, kind: "percent", value: 100 }], order: null }, null);
    await pay(cashier, o.id, { method: "cash", close: true });
    const r = await refund(cashier, o.id, { itemIds: [a.id] });
    expect(r.refunds.reduce((s, x) => s + x.amount, 0)).toBe(0);
    expect(r.order).toMatchObject({ total: P.price, paymentStatus: "paid" });
  });

  it("a fixed order discount shrinks with the refunded items", async () => {
    const o = await createPosOrder(cashier, { type: "takeaway", items: [line(1), line(1)] });
    const [a] = (await getOrder(o.id)).items;
    await setDiscountRules(cashier, o.id, { lines: [], order: { kind: "amount", value: 1000 } }, null);
    await pay(cashier, o.id, { method: "cash", close: true });
    const r = await refund(cashier, o.id, { itemIds: [a.id] });
    expect(r.refunds.reduce((s, x) => s + x.amount, 0)).toBe(P.price - 500);
    expect(r.order.total).toBe(P.price - 500);
    expect(due(r.order)).toBe(0);
  });

  it("a refund of a plain amount isn't owed again, and the next payment finds nothing due", async () => {
    const o = await createPosOrder(cashier, { type: "takeaway", items: [line(2)] });
    await pay(cashier, o.id, { method: "cash" });
    const r = await refund(cashier, o.id, { amount: 500 });
    expect(r.order).toMatchObject({ total: P.price * 2 - 500, credit: 500, paymentStatus: "paid" });
    expect(due(r.order)).toBe(0);
    expect(await code(pay(cashier, o.id, { method: "cash" }))).toBe("nothing_due");
  });

  it("line shares add up exactly", () => {
    const v = netLineValues([1, 2, 3].map((k) => ({ key: k, total: 1000 })), new Map([[1, 100]]), 100);
    expect([...v.values()].reduce((s, x) => s + x, 0)).toBe(3000 - 100 - 100);
  });
});

describe("unpaid means unpaid", () => {
  it("a wrong payment taken back leaves the order unpaid, and the table can't be cleared", async () => {
    const t = await table();
    const o = await createPosOrder(cashier, { type: "dine_in", tableId: t.id, items: [line(2)] });
    await pay(cashier, o.id, { method: "card", amount: 1000 });
    const back = await refund(cashier, o.id, { amount: 1000 });
    expect(back.order.paymentStatus).toBe("unpaid");
    expect(await code(clearTable(waiter, t.id))).toBe("table_unpaid");
    expect(await code(setStatus(cashier, o.id, "closed"))).toBe("order_not_paid");
    await pay(cashier, o.id, { method: "cash" });
    await clearTable(waiter, t.id);
  });

  it("one open order per table; clearing looks at every order", async () => {
    const t = await table();
    const qr = await placeQrOrder({ token: t.token, items: [line()] });
    const clash = await createPosOrder(cashier, { type: "dine_in", tableId: t.id, items: [line()] }).then(() => null, (e) => e);
    expect(clash).toMatchObject({ code: "table_has_order", details: { orderId: qr.orderId } });
    await acceptRound(waiter, qr.orderId, 1);
    expect(await code(clearTable(waiter, t.id))).toBe("table_unpaid");
    await setStatus(manager, qr.orderId, "cancelled");
    await clearTable(waiter, t.id);
    const [free] = await db.select().from(tables).where(eq(tables.id, t.id));
    expect(free.sessionId).toBeNull();
  });
});

describe("approvals", () => {
  it("one PIN is one use, for that cashier only", async () => {
    const { token } = await issueApproval("8642", "refund", b, cashier.staffId);
    const a = await requireApproval(cashier, "refund", b, token);
    expect(await code(requireApproval({ ...cashier, staffId: waiter.staffId }, "refund", b, token))).toBe("approval_invalid");
    spendApproval(a);
    expect(await code(requireApproval(cashier, "refund", b, token))).toBe("approval_invalid");
    expect(() => spendApproval(a)).toThrow();
  });

  it("adding items under an approved percentage needs a new approval", async () => {
    const { token } = await issueApproval("8642", "discount", b, cashier.staffId);
    const o = await checkout(cashier, { type: "takeaway", items: [line()], discounts: { lines: [], order: { kind: "percent", value: 50 } }, approval: token });
    expect(await code(checkout(cashier, { orderId: o.id, type: "takeaway", items: [line(10)], discounts: { lines: [], order: { kind: "percent", value: 50 } } }))).toBe("approval_required");
    expect(await code(checkout(cashier, { orderId: o.id, type: "takeaway", items: [line(10)] }))).toBe("discounts_required");
    expect((await getOrder(o.id)).items).toHaveLength(1);
  });

  it("a checkout whose discount fails leaves nothing behind", async () => {
    const o = await createPosOrder(cashier, { type: "takeaway", items: [line(2)] });
    await pay(cashier, o.id, { method: "cash", amount: P.price * 2 - 100 });
    const fail = await code(checkout(manager, { orderId: o.id, type: "dine_in", items: [line()], discounts: { lines: [], order: { kind: "percent", value: 90 } } }));
    expect(fail).toBe("would_overpay");
    expect((await getOrder(o.id)).items.filter((i) => i.status !== "void")).toHaveLength(1);
  });

  it("voids and cancellations leave a trace; a waiter can't cancel accepted items", async () => {
    const o = await createPosOrder(cashier, { type: "takeaway", items: [line(), line()] });
    const [i1] = (await getOrder(o.id)).items;
    // a cashier needs a manager's PIN for each: one PIN, one void
    expect(await code(voidItem(cashier, o.id, i1.id, "wrong"))).toBe("approval_required");
    const pin1 = await issueApproval("8642", "void", b, cashier.staffId);
    await voidItem(cashier, o.id, i1.id, "wrong", { approval: pin1.token });
    expect(await code(setStatus(waiter, o.id, "cancelled"))).toBe("role_not_allowed");
    expect(await code(setStatus(cashier, o.id, "cancelled", { approval: pin1.token }))).toBe("approval_invalid");
    const pin2 = await issueApproval("8642", "void", b, cashier.staffId);
    await setStatus(cashier, o.id, "cancelled", { approval: pin2.token });
    const log = await db.select().from(posApprovals).where(and(eq(posApprovals.orderId, o.id), eq(posApprovals.action, "void")));
    expect(log.map((l) => l.amount)).toEqual([P.price, P.price]);
    expect(log.every((l) => l.managerId === manager.staffId)).toBe(true); // who allowed it
    const today = businessDate();
    const { voids } = await salesBreakdown({ branchId: b, from: today, to: today });
    expect(voids.find((v) => v.staffId === cashier.staffId)!.amount).toBeGreaterThanOrEqual(P.price * 2);
  });
});

describe("dine-in needs a table", () => {
  it("at a branch with tables, a cashier's dine-in order must sit at one", async () => {
    expect(await code(createPosOrder(cashier, { type: "dine_in", items: [line()] }))).toBe("table_required");
    const t = await table();
    const o = await createPosOrder(cashier, { type: "dine_in", tableId: t.id, items: [line()] });
    expect(o.tableId).toBe(t.id);
    expect(await code(createPosOrder(cashier, { type: "dine_in", tableId: t.id, items: [line()] }))).toBe("table_has_order");
  });
});

describe("orders left from an earlier day", () => {
  it("clear themselves: paid ones close, unpaid ones are cancelled (made = waste), untouched rounds drop; tables free up", async () => {
    const t1 = await table();
    const paidQr = await placeQrOrder({ token: t1.token, items: [line()] });
    await acceptRound(waiter, paidQr.orderId, 1);
    await pay(cashier, paidQr.orderId, { method: "cash" });
    const t2 = await table();
    const unpaid = await placeQrOrder({ token: t2.token, items: [line()] });
    await acceptRound(waiter, unpaid.orderId, 1);
    await setStatus(manager, unpaid.orderId, "ready"); // made
    const t3 = await table();
    const never = await placeQrOrder({ token: t3.token, items: [line()] });
    const ids = [paidQr.orderId, unpaid.orderId, never.orderId];
    await db.update(orders).set({ businessDate: "2020-01-01" }).where(inArray(orders.id, ids));
    const done = await expireOldOrders();
    expect(done.closed).toBeGreaterThanOrEqual(1);
    expect(done.cancelled).toBeGreaterThanOrEqual(2);
    expect((await getOrder(paidQr.orderId)).status).toBe("closed");
    expect((await getOrder(unpaid.orderId)).status).toBe("cancelled");
    expect((await getOrder(never.orderId)).status).toBe("cancelled");
    const freed = await db.select({ s: tables.sessionId }).from(tables).where(inArray(tables.id, [t1.id, t2.id, t3.id]));
    expect(freed.every((x) => x.s === null)).toBe(true);
    const log = await db.select().from(posApprovals).where(and(eq(posApprovals.orderId, unpaid.orderId), eq(posApprovals.action, "void")));
    expect(log[0]?.details).toMatchObject({ dayEnd: true });
  });
});

describe("sent twice, done once", () => {
  it("same request id gives the first answer; a failed one can be retried", async () => {
    let n = 0;
    const run = () => once("t", "11111111-1111-4111-8111-111111111111", async () => ++n);
    expect(await Promise.all([run(), run(), run()])).toEqual([1, 1, 1]);
    let tries = 0;
    const flaky = () => once("t", "22222222-2222-4222-8222-222222222222", async () => { if (++tries === 1) throw new Error("x"); return tries; });
    await expect(flaky()).rejects.toThrow();
    expect(await flaky()).toBe(2);
  });

  it("parallel taps on call waiter make one call", async () => {
    const t = await table();
    const out = await Promise.all(Array.from({ length: 6 }, () => createCall(t.token, "waiter")));
    expect(new Set(out.map((x) => x.call.id)).size).toBe(1);
    expect(out.filter((x) => x.created)).toHaveLength(1);
  });
});

describe("reports", () => {
  it("money counts on the day and for the person it moved; handed-back money isn't sales", async () => {
    const today = businessDate();
    const before = await salesReport({ branchId: b, from: today, to: today });
    const o = await createPosOrder(cashier, { type: "takeaway", items: [line(2)] });
    await db.update(orders).set({ businessDate: "2026-01-05" }).where(eq(orders.id, o.id)); // an older order
    await pay(cashier, o.id, { method: "cash", close: true });
    await refund(manager, o.id, { amount: 1000 });
    const after = await salesReport({ branchId: b, from: today, to: today });
    expect(after.summary.collected - before.summary.collected).toBe(P.price * 2);
    expect(after.summary.refunded - before.summary.refunded).toBe(1000);
    const old = await salesReport({ branchId: b, from: "2026-01-05", to: "2026-01-05" });
    expect(old.summary.sales).toBe(P.price * 2 - 1000);
    expect(old.summary.collected).toBe(0);
    const { byCashier } = await salesBreakdown({ branchId: b, from: today, to: today });
    expect(byCashier.find((c) => c.staffId === manager.staffId)!.amount).toBeLessThanOrEqual(-1000 + 0);
  });

  it("an order nobody accepted is not a sale", async () => {
    const today = businessDate();
    const before = await salesReport({ branchId: b, from: today, to: today });
    const t = await table();
    const q = await placeQrOrder({ token: t.token, items: [line()] });
    expect((await salesReport({ branchId: b, from: today, to: today })).summary.sales).toBe(before.summary.sales);
    await rejectRound(waiter, q.orderId, 1);
    await clearTable(waiter, t.id);
  });
});

describe("stock", () => {
  const item = async (suffix: string) => saveStockItem(owner, null, { nameAr: `فحص ${suffix}`, nameEn: `Audit ${suffix} ${Date.now()}`, category: "dry", baseUnit: "g", purchaseUnitAr: "كغ", purchaseUnitEn: "kg", purchaseFactor: 1000, costMf: 0, shelfLifeDays: null, isPrepared: false, track: true, active: true });
  const onHand = async (itemId: number, locationId?: number) => (await db.select().from(stockBatches).where(and(eq(stockBatches.itemId, itemId), eq(stockBatches.branchId, b), locationId ? eq(stockBatches.locationId, locationId) : undefined))).reduce((s, x) => s + x.qty, 0);
  const locs = async () => db.select().from(storageLocations).where(and(eq(storageLocations.branchId, b), eq(storageLocations.active, true), eq(storageLocations.type, "dry")));

  it("two counts of one shelf book the loss once", async () => {
    const [dry] = await locs();
    const i = await item("count");
    await receiveStock(manager, { branchId: b, lines: [{ itemId: i.id, locationId: dry.id, qty: 10, unitPrice: 1000 }] });
    const c = () => submitCount(keeper, { branchId: b, locationId: dry.id, blind: true, lines: [{ itemId: i.id, counted: 8000 }] });
    const [c1, c2] = [await c(), await c()];
    await approveCount(manager, c1.id);
    await approveCount(manager, c2.id);
    expect(await onHand(i.id)).toBe(8000);
  });

  it("the same item on two delivery lines gets the right average cost", async () => {
    const i = await item("cost");
    await receiveStock(manager, { branchId: b, lines: [{ itemId: i.id, qty: 5, unitPrice: 2000 }] });
    await receiveStock(manager, { branchId: b, lines: [{ itemId: i.id, qty: 5, unitPrice: 4000 }, { itemId: i.id, qty: 5, unitPrice: 4000 }] });
    const [row] = await db.select().from(stockItems).where(eq(stockItems.id, i.id));
    expect(row.costMf).toBe(3333);
  });

  it("the unit is locked once there is stock; shared data is the owner's", async () => {
    const i = await item("unit");
    await receiveStock(manager, { branchId: b, lines: [{ itemId: i.id, qty: 1, unitPrice: 1000 }] });
    const rest = Object.fromEntries(Object.entries(i).filter(([k]) => !["id", "code", "createdAt"].includes(k))) as never;
    expect(await code(saveStockItem(owner, i.id, { ...(rest as object), baseUnit: "pcs" } as never))).toBe("unit_locked");
    for (const who of [manager, { ...keeper }, { ...manager, role: "kitchen" as const }]) {
      expect(await code(saveStockItem(who, i.id, rest))).toBe("role_not_allowed");
      expect(await code(saveRecipe(who, P.id, { lines: [] }))).toBe("role_not_allowed");
      expect(await code(saveSupplier(who, null, { name: "x" } as never))).toBe("role_not_allowed");
    }
  });

  it("blind receiving must count every line", async () => {
    const i = await item("transfer");
    const otherManager = { ...manager, branchId: b2 }; // the owner only follows stock; a branch manager moves it
    await receiveStock(otherManager, { branchId: b2, lines: [{ itemId: i.id, qty: 2, unitPrice: 1000 }] });
    const tr = await createTransfer(otherManager, { fromBranchId: b2, toBranchId: b, lines: [{ itemId: i.id, qty: 500 }] });
    expect(await code(receiveTransfer(keeper, tr.id, { complete: true }))).toBe("count_every_line");
  });

  it("stock keepers can't receive deliveries, send transfers or approve", async () => {
    expect(await code(receiveStock(keeper, { branchId: b, lines: [{ itemId: 1, qty: 1, unitPrice: 1 }] }))).toBe("role_not_allowed");
    expect(await code(createTransfer(keeper, { fromBranchId: b, toBranchId: b2, lines: [{ itemId: 1, qty: 1 }] }))).toBe("role_not_allowed");
    expect(await code(approveCount(keeper, 1))).toBe("role_not_allowed");
  });
});
