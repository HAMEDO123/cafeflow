/**
 * orders.ts against a real Postgres (cafeflow_test, seeded by tests/global-setup.ts).
 */
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, getPool } from "@/db";
import { branches, optionGroups, options, products, productSizes, shifts, staff, tables } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { subscribe, type StampedEvent } from "@/server/bus";
import { createCall, markCallDone } from "@/server/calls";
import { AppError } from "@/server/errors";
import {
  acceptRound,
  addItems,
  createPosOrder,
  getOrder,
  getTableView,
  clearTable,
  pay,
  placeQrOrder,
  refund,
  rejectRound,
  setDiscountRules,
  setStatus,
  voidItem,
} from "@/server/orders";
import { salesReport } from "@/server/reports";
import { issueApproval } from "@/server/pos-approval";
import { listTablesWithStatus } from "@/server/tables";
import { closeShift, openShift, shiftSummary } from "@/server/shifts";

let midtown: number;
let downtown: number;
let tokens: string[] = [];
let waiter: Actor;
let cashier: Actor;

/** Cold Brew: sizes small/medium, required flavor + milk groups, optional extras. */
let coldBrew: { id: number; small: { id: number; price: number }; medium: { id: number; price: number }; required: { groupId: number; optionId: number; price: number }[]; extra: { id: number; price: number } };
/** Espresso: no sizes, one required flavor group (default "No Flavor", +0). */
let espresso: { id: number; price: number; defaults: number[] };
let pizzaId: number;
const events: StampedEvent[] = [];
let unsubscribe: () => void;

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof AppError) return err.code;
    throw err;
  }
  throw new Error("expected an AppError");
}

beforeAll(async () => {
  const bs = await db.select().from(branches);
  midtown = bs.find((b) => b.slug === "midtown")!.id;
  downtown = bs.find((b) => b.slug === "downtown")!.id;
  tokens = (await db.select().from(tables).where(eq(tables.branchId, midtown)).orderBy(tables.sort)).map((t) => t.token);
  const people = await db.select().from(staff);
  const actor = (role: string, branchId: number | null): Actor => {
    const s = people.find((p) => p.role === role)!;
    return { staffId: s.id, role: s.role, branchId };
  };
  waiter = actor("waiter", midtown);
  cashier = actor("cashier", midtown);


  const [cb] = await db.select().from(products).where(eq(products.sourceRef, "p-10359"));
  const sizes = await db.select().from(productSizes).where(eq(productSizes.productId, cb.id)).orderBy(productSizes.sort);
  const groups = await db.select().from(optionGroups).where(eq(optionGroups.productId, cb.id)).orderBy(optionGroups.sort);
  const required = [];
  let extra = { id: 0, price: 0 };
  for (const g of groups) {
    const opts = await db.select().from(options).where(eq(options.groupId, g.id)).orderBy(options.sort);
    if (g.required) {
      const def = opts.find((o) => o.isDefault) ?? opts[0];
      required.push({ groupId: g.id, optionId: def.id, price: def.price });
    } else {
      extra = { id: opts[0].id, price: opts[0].price };
    }
  }
  coldBrew = { id: cb.id, small: sizes[0], medium: sizes[1], required, extra };
  const [esp] = await db.select().from(products).where(eq(products.sourceRef, "p-10342"));
  const espGroups = await db.select().from(optionGroups).where(and(eq(optionGroups.productId, esp.id), eq(optionGroups.required, true)));
  const defaults: number[] = [];
  let defaultsPrice = 0;
  for (const g of espGroups) {
    const [def] = await db.select().from(options).where(and(eq(options.groupId, g.id), eq(options.isDefault, true)));
    defaults.push(def.id);
    defaultsPrice += def.price;
  }
  espresso = { id: esp.id, price: esp.price + defaultsPrice, defaults };
  const [pizza] = await db.select().from(products).where(eq(products.nameEn, "Margherita Pizza"));
  pizzaId = pizza.id;
  unsubscribe = subscribe((e) => events.push(e));
});

afterAll(async () => {
  unsubscribe?.();
  await getPool().end();
});

const coldBrewLine = (qty = 1, withExtra = false) => ({
  productId: coldBrew.id,
  sizeId: coldBrew.medium.id,
  optionIds: [...coldBrew.required.map((r) => r.optionId), ...(withExtra ? [coldBrew.extra.id] : [])],
  qty,
});
const coldBrewUnit = (withExtra = false) =>
  coldBrew.medium.price + coldBrew.required.reduce((s, r) => s + r.price, 0) + (withExtra ? coldBrew.extra.price : 0);
const espressoLine = (qty = 1) => ({ productId: espresso.id, optionIds: espresso.defaults, qty });

describe("QR order flow", () => {
  let orderId: string;
  let guest: string;

  it("seed sanity: Cold Brew has 2 sizes, required groups and an extra", () => {
    expect(coldBrew.small.price).toBe(3000);
    expect(coldBrew.medium.price).toBe(3600);
    expect(coldBrew.required.length).toBeGreaterThan(0);
    expect(coldBrew.extra.price).toBe(400);
  });

  it("rejects tampered prices, foreign options and missing sizes from the customer", async () => {
    expect(await code(placeQrOrder({ token: tokens[0], items: [{ ...coldBrewLine(), expectedUnitPrice: 1 }] }))).toBe("price_changed");
    const [foreign] = await db.select().from(options).limit(1); // belongs to some other product's group
    const [g] = await db.select().from(optionGroups).where(eq(optionGroups.id, foreign.groupId));
    expect(g.productId).not.toBe(coldBrew.id);
    expect(await code(placeQrOrder({ token: tokens[0], items: [{ ...coldBrewLine(), optionIds: [...coldBrewLine().optionIds, foreign.id] }] }))).toBe("invalid_option");
    expect(await code(placeQrOrder({ token: tokens[0], items: [{ ...coldBrewLine(), sizeId: null }] }))).toBe("size_required");
    expect(await code(placeQrOrder({ token: "nope", items: [coldBrewLine()] }))).toBe("table_not_found");
  });

  it("places a pending order with server-computed totals and emits order.created", async () => {
    events.length = 0;
    const res = await placeQrOrder({ token: tokens[0], items: [coldBrewLine(2, true), { ...espressoLine(1), note: "hot" }], note: "window seat" });
    expect(res.created).toBe(true);
    expect(res.round).toBe(1);
    orderId = res.orderId;
    guest = res.session; // this "phone" now holds table 1
    const order = await getOrder(orderId);
    const expected = coldBrewUnit(true) * 2 + espresso.price;
    expect(order).toMatchObject({ status: "pending", source: "qr", subtotal: expected, total: expected, paymentStatus: "unpaid" });
    expect(order.tax).toBe(Math.round((expected * 8) / 108));
    expect(order.items.every((i) => i.status === "pending" && i.addedRound === 1)).toBe(true);
    expect(order.items[0].options.length).toBe(coldBrew.required.length + 1);
    expect(events.map((e) => e.type)).toEqual(["table.updated", "order.created"]);
    expect(events[1]).toMatchObject({ orderId, branchId: midtown, status: "pending" });
  });

  it("a second submission becomes round 2 of the same order", async () => {
    const res = await placeQrOrder({ token: tokens[0], items: [espressoLine(2)], guest });
    expect(res).toMatchObject({ orderId, created: false, round: 2 });
    const view = await getTableView(tokens[0], guest);
    expect(view.order?.rounds).toEqual([
      { round: 1, status: "pending" },
      { round: 2, status: "pending" },
    ]);
  });

  it("payment is refused while the order is pending", async () => {
    expect(await code(pay(cashier, orderId, { method: "cash" }))).toBe("order_pending");
  });

  it("waiter accepts round 1 and rejects round 2", async () => {
    events.length = 0;
    const accepted = await acceptRound(waiter, orderId, 1);
    expect(accepted.status).toBe("accepted");
    expect(await code(acceptRound(waiter, orderId, 1))).toBe("round_not_pending");
    const rejected = await rejectRound(waiter, orderId, 2, "out of stock");
    expect(rejected.status).toBe("accepted");
    expect(rejected.total).toBe(coldBrewUnit(true) * 2 + espresso.price);
    expect(events.map((e) => e.type === "order.updated" && e.reason)).toEqual(["round_accepted", "round_rejected"]);
  });

  it("waiters cannot void accepted items; cashiers need a manager's PIN", async () => {
    const order = await getOrder(orderId);
    const esp = order.items.find((i) => i.productId === espresso.id && i.status === "accepted")!;
    expect(await code(voidItem(waiter, orderId, esp.id))).toBe("role_not_allowed");
    expect(await code(voidItem(cashier, orderId, esp.id))).toBe("approval_required");
    const { token } = await issueApproval("8642", "void", midtown, cashier.staffId);
    const after = await voidItem(cashier, orderId, esp.id, "customer changed mind", { approval: token });
    expect(after.total).toBe(coldBrewUnit(true) * 2);
  });

  it("requires an open shift to take payment", async () => {
    expect(await code(pay(cashier, orderId, { method: "cash" }))).toBe("no_open_shift");
  });

  it("partial cash with change, then card for the rest; items end paid", async () => {
    await openShift(cashier, { openingCash: 20000 });
    const total = coldBrewUnit(true) * 2;
    events.length = 0;
    const first = await pay(cashier, orderId, { method: "cash", amount: 3000, tendered: 5000 });
    expect(first.payment).toMatchObject({ amount: 3000, tendered: 5000, change: 2000, method: "cash" });
    expect(first.order).toMatchObject({ paidTotal: 3000, paymentStatus: "partial" });
    expect(await code(pay(cashier, orderId, { method: "card", amount: total }))).toBe("overpayment");
    const second = await pay(cashier, orderId, { method: "card" });
    expect(second.payment.amount).toBe(total - 3000);
    expect(second.order.paymentStatus).toBe("paid");
    const order = await getOrder(orderId);
    expect(order.items.filter((i) => i.status !== "void").every((i) => i.paid)).toBe(true);
    expect(events.map((e) => e.type)).toEqual(["order.paid", "order.paid"]);
  });

  it("refunding the only remaining line voids it and marks the order refunded", async () => {
    const order = await getOrder(orderId);
    const item = order.items.find((i) => i.status !== "void")!;
    const res = await refund(cashier, orderId, { itemIds: [item.id], reason: "spilled" });
    // Allocated newest payment first (card), then the cash one.
    expect(res.refunds.reduce((s, r) => s + r.amount, 0)).toBe(item.total);
    expect(res.refunds.length).toBe(2);
    expect(res.order).toMatchObject({ total: 0, refundedTotal: item.total, paymentStatus: "refunded" });
    const after = await getOrder(orderId);
    expect(after.items.find((i) => i.id === item.id)).toMatchObject({ status: "void", paid: false, voidReason: "refunded" });
  });

  it("closes the order and frees the table", async () => {
    const closed = await setStatus(waiter, orderId, "closed");
    expect(closed.status).toBe("closed");
    const view = await getTableView(tokens[0]);
    expect(view.order).toBeNull();
  });
});

describe("POS orders, by-item payment, discount, refunds, shifts", () => {
  let orderId: string;
  const unit = () => coldBrewUnit(false);

  it("POS order is accepted immediately and numbered per day", async () => {
    const order = await createPosOrder(cashier, { type: "takeaway", items: [coldBrewLine(1), espressoLine(2)] });
    orderId = order.id;
    expect(order).toMatchObject({ status: "accepted", source: "pos", total: unit() + espresso.price * 2 });
    expect(order.number).toBeGreaterThan(1);
  });

  it("refuses products that are off at the branch (pizza at Downtown St)", async () => {
    const downtownCashier = { ...cashier, branchId: downtown };
    expect(await code(createPosOrder(downtownCashier, { type: "takeaway", items: [{ productId: pizzaId, qty: 1, optionIds: [] }] }))).toBe("product_unavailable");
  });

  it("can't act on another branch's order", async () => {
    expect(await code(setDiscountRules({ ...cashier, branchId: downtown }, orderId, { lines: [], order: { kind: "amount", value: 100 } }, null))).toBe("wrong_branch");
  });

  it("splits by item across two people", async () => {
    const order = await getOrder(orderId);
    const cb = order.items.find((i) => i.productId === coldBrew.id)!;
    const esp = order.items.find((i) => i.productId === espresso.id)!;
    const a = await pay(cashier, orderId, { method: "cliq", itemIds: [cb.id] });
    expect(a.payment).toMatchObject({ amount: cb.total, itemIds: [cb.id] });
    expect(a.order.paymentStatus).toBe("partial");
    expect(await code(pay(cashier, orderId, { method: "cash", itemIds: [cb.id] }))).toBe("item_already_paid");
    const b = await pay(cashier, orderId, { method: "cash", itemIds: [esp.id], tendered: 10000 });
    expect(b.payment.change).toBe(10000 - esp.total);
    expect(b.order.paymentStatus).toBe("paid");
  });

  it("discount on a fresh order lowers total and tax; can't push below paid", async () => {
    const o = await createPosOrder(cashier, { type: "takeaway", tableId: null, items: [espressoLine(5)] });
    const d = await setDiscountRules(cashier, o.id, { lines: [], order: { kind: "amount", value: 1000 } }, null);
    expect(d.total).toBe(espresso.price * 5 - 1000);
    expect(d.tax).toBe(Math.round((d.total * 8) / 108));
    await pay(cashier, o.id, { method: "card", amount: d.total - 500 });
    expect(await code(setDiscountRules(cashier, o.id, { lines: [], order: { kind: "percent", value: 100 } }, null))).toBe("would_overpay");
    const paid = await pay(cashier, o.id, { method: "cash", close: true });
    expect(paid.order).toMatchObject({ paymentStatus: "paid", status: "closed" });
  });

  it("cancel requires refunding first; then it voids everything", async () => {
    const o = await createPosOrder(cashier, { type: "takeaway", items: [espressoLine(1)] });
    await pay(cashier, o.id, { method: "cash" });
    expect(await code(setStatus(cashier, o.id, "cancelled"))).toBe("refund_first");
    const r = await refund(cashier, o.id, { amount: espresso.price, reason: "mistake" });
    expect(r.order.paymentStatus).toBe("unpaid"); // still open with something to pay
    const c = await setStatus(cashier, o.id, "cancelled", { approval: (await issueApproval("8642", "void", midtown, cashier.staffId)).token });
    expect(c).toMatchObject({ status: "cancelled", total: 0 });
  });

  it("adds a round to an open order from the POS", async () => {
    const o = await createPosOrder(cashier, { type: "takeaway", items: [espressoLine(1)] });
    const next = await addItems(cashier, o.id, [espressoLine(1)]);
    expect(next.total).toBe(espresso.price * 2);
    const detail = await getOrder(o.id);
    expect(detail.items.map((i) => [i.addedRound, i.status])).toEqual([
      [1, "accepted"],
      [2, "accepted"],
    ]);
  });

  it("shift summary and close: expected = opening + cash - cash refunds", async () => {
    const [shiftRow] = await db.select().from(shifts).where(and(eq(shifts.staffId, cashier.staffId), isNull(shifts.closedAt)));
    const before = await shiftSummary(shiftRow.id);
    expect(before.expectedCash).toBe(20000 + before.byMethod.cash - before.refundsByMethod.cash);
    expect(before.byMethod.card).toBeGreaterThan(0);
    expect(before.byMethod.cliq).toBeGreaterThan(0);
    const closed = await closeShift(cashier, { shiftId: shiftRow.id, countedCash: before.expectedCash + 500 });
    expect(closed.difference).toBe(500);
    expect(closed.shift.closedAt).not.toBeNull();
  });
});

describe("calls and reports", () => {
  it("call waiter is de-duplicated and emits call.created/done", async () => {
    events.length = 0;
    const a = await createCall(tokens[3], "bill");
    const b = await createCall(tokens[3], "bill");
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    await markCallDone(waiter, a.call.id);
    expect(events.map((e) => e.type)).toEqual(["call.created", "call.done"]);
  });

  it("concurrent first orders from two phones: one holds the table, the other gets table_busy", async () => {
    const results = await Promise.allSettled([
      placeQrOrder({ token: tokens[5], items: [espressoLine(1)] }),
      placeQrOrder({ token: tokens[5], items: [espressoLine(1)] }),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect((failed[0].reason as { code?: string }).code).toBe("table_busy");
  });

  it("the first phone holds the table until staff clear it; other phones see busy", async () => {
    const first = await placeQrOrder({ token: tokens[6], items: [espressoLine(1)] });
    const busyView = await getTableView(tokens[6], "another-phone");
    expect(busyView).toMatchObject({ busy: true, order: null, openCalls: [] });
    expect((await getTableView(tokens[6], first.session)).busy).toBe(false);
    expect(await code(placeQrOrder({ token: tokens[6], items: [espressoLine(1)], guest: "another-phone" }))).toBe("table_busy");
    expect(await code(createCall(tokens[6], "waiter", "another-phone"))).toBe("table_busy");
    const tableId = busyView.table.id;
    // waiting to be accepted, then unpaid: refused
    expect(await code(clearTable(waiter, tableId))).toBe("round_pending");
    await acceptRound(waiter, first.orderId, 1);
    expect(await code(clearTable(waiter, tableId))).toBe("table_unpaid");
    const shift = await openShift(cashier, { openingCash: 0 });
    await pay(cashier, first.orderId, { method: "card", close: true });
    await closeShift(cashier, { shiftId: shift.id, countedCash: 0 });
    // paid, but the guests' phone still holds the table
    expect((await getTableView(tokens[6], "another-phone")).busy).toBe(true);
    events.length = 0;
    await clearTable(waiter, tableId);
    expect(events.map((e) => e.type)).toContain("table.updated");
    expect((await getTableView(tokens[6], "another-phone")).busy).toBe(false);
    const next = await placeQrOrder({ token: tokens[6], items: [espressoLine(1)], guest: "another-phone" });
    expect(next.created).toBe(true);
    expect(next.session).not.toBe(first.session);
  });

  it("paying a table order nobody's phone holds still keeps the table busy until cleared", async () => {
    const tableId = (await getTableView(tokens[7])).table.id;
    const first = await placeQrOrder({ token: tokens[7], items: [espressoLine(1)] });
    await db.update(tables).set({ sessionId: null }).where(eq(tables.id, tableId)); // like an order made before sessions
    await acceptRound(waiter, first.orderId, 1);
    const shift = await openShift(cashier, { openingCash: 0 });
    await setStatus(cashier, first.orderId, "served"); // served, so paying closes it
    await pay(cashier, first.orderId, { method: "card", close: true });
    await closeShift(cashier, { shiftId: shift.id, countedCash: 0 });
    expect((await getTableView(tokens[7], "any-phone")).busy).toBe(true);
    const board = async () => (await listTablesWithStatus(midtown)).find((x) => x.id === tableId)!;
    expect(await board()).toMatchObject({ occupied: true, order: null, lastOrderId: first.orderId });
    await clearTable(waiter, tableId);
    expect((await getTableView(tokens[7], "any-phone")).busy).toBe(false);
    expect(await board()).toMatchObject({ occupied: false, lastOrderId: null });
  });

  it("sales report reflects today's activity", async () => {
    const report = await salesReport({ branchId: midtown });
    expect(report.summary.orders).toBeGreaterThan(0);
    expect(report.summary.collected).toBeGreaterThan(0);
    expect(report.byHour).toHaveLength(24);
    expect(report.byMethod.map((m) => m.method)).toEqual(["cash", "card", "cliq", "online", "app"]);
    expect(report.topItems[0].qty).toBeGreaterThan(0);
    const cat = report.byCategory.reduce((s, c) => s + c.sales, 0);
    expect(cat).toBe(report.summary.subtotal);
  });
});
