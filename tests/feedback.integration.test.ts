/**
 * Guest ratings (src/server/feedback.ts): the signed code, one rating per order with its timings and
 * staff, the live event, and the manager/owner side (summary by area, follow-up, branch scope).
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import { branches, feedback, orderItems, orders, productSizes, products, staff } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { subscribe, type StampedEvent } from "@/server/bus";
import { createTables } from "@/server/admin-tables";
import { feedbackCode, feedbackContext, feedbackSchema, feedbackSummary, listFeedback, resolveFeedback, submitFeedback } from "@/server/feedback";
import { acceptRound, createPosOrder, getTableView, markPrepared, pay, placeQrOrder, rejectRound, setStatus } from "@/server/orders";
import { openShift } from "@/server/shifts";
import { businessDate } from "@/server/time";

const run = Date.now().toString(36);
const fails = async (p: Promise<unknown>) => ((await p.then(() => ({ code: "no error" }), (e) => e)) as { code?: string }).code;
let b1: number, b2: number;
let cashier: Actor, barista: Actor, manager: Actor, manager2: Actor, waiter: Actor;
let item: { productId: number; sizeId: number };
const line = () => [{ ...item, qty: 1, optionIds: [] }];
const person = async (role: "barista" | "waiter" | "cashier" | "manager", branchId: number): Promise<Actor> => {
  const [s] = await db.insert(staff).values({ name: `${role} fb${run} ${branchId}`, role, branchId }).returning();
  return { staffId: s.id, role, branchId };
};
/** A takeaway the cashier rang up and the barista made. */
const madeOrder = async () => {
  const o = await createPosOrder(cashier, { type: "takeaway", items: line() });
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, o.id));
  await markPrepared(barista, o.id, items.map((i) => i.id), true);
  return o;
};
const day = () => businessDate();

beforeAll(async () => {
  const stores = await db.select().from(branches).where(eq(branches.kind, "store")).orderBy(branches.id).limit(2);
  [b1, b2] = stores.map((b) => b.id);
  cashier = await person("cashier", b1);
  barista = await person("barista", b1);
  manager = await person("manager", b1);
  manager2 = await person("manager", b2);
  waiter = await person("waiter", b1);
  await openShift(cashier, { openingCash: 0 });
  const rows = await db.select({ productId: products.id, sizeId: productSizes.id }).from(products).innerJoin(productSizes, eq(productSizes.productId, products.id)).orderBy(products.id).limit(40);
  for (const r of rows) {
    const ok = await createPosOrder(cashier, { type: "takeaway", items: [{ ...r, qty: 1, optionIds: [] }] }).catch(() => null);
    if (ok) {
      item = r;
      break;
    }
  }
  expect(item).toBeTruthy();
});

describe("the code", () => {
  it("only the signed code opens an order's rating", async () => {
    const o = await madeOrder();
    const code = feedbackCode(o.id);
    expect((await feedbackContext(code)).order.number).toBe(o.number);
    expect(await fails(feedbackContext(`${o.id}.AAAAAAAAAAAAAAAA`))).toBe("feedback_not_found");
    expect(await fails(feedbackContext(o.id))).toBe("feedback_not_found");
    expect(await fails(submitFeedback(`${o.id}.x`, { rating: 5, issues: [], praise: [], callback: false }))).toBe("feedback_not_found");
  });

  it("the guest's table view carries it, and says when it was rated", async () => {
    const [table] = await createTables({ branchId: b1, labels: [`FB${run}`] });
    const placed = await placeQrOrder({ token: table.token, items: line(), guest: null });
    const view = await getTableView(table.token, (await db.query.tables.findFirst({ where: (t, { eq: is }) => is(t.id, table.id) }))?.sessionId ?? null);
    expect(view.order?.feedback.code).toBe(feedbackCode(placed.orderId));
    expect(view.order?.feedback.rated).toBe(false);
    expect(await fails(submitFeedback(view.order!.feedback.code, { rating: 4, issues: [], praise: [], callback: false }))).toBe("feedback_too_early");
    await rejectRound(waiter, placed.orderId, 1);
  });
});

describe("rating", () => {
  it("a low rating keeps what went wrong, how long it took and who made it; once only", async () => {
    const o = await madeOrder();
    const events: StampedEvent[] = [];
    const stop = subscribe((e) => void events.push(e));
    const { id } = await submitFeedback(feedbackCode(o.id), { rating: 2, issues: ["taste", "slow", "taste"], praise: ["fast"], comment: "  cold  ", phone: "079 555 1234", callback: true });
    stop();
    const [row] = await db.select().from(feedback).where(eq(feedback.id, id));
    expect(row).toMatchObject({ branchId: b1, rating: 2, issues: ["taste", "slow"], praise: [], comment: "cold", phone: "0795551234", callback: true, status: "new" });
    expect(row.waitMinutes).not.toBeNull();
    expect(row.prepMinutes).not.toBeNull();
    expect(row.staff).toEqual([{ role: "made", name: `barista fb${run} ${b1}` }, { role: "served", name: `cashier fb${run} ${b1}` }]);
    expect(events).toContainEqual(expect.objectContaining({ type: "feedback.created", branchId: b1, rating: 2, areas: ["bar", "service"], number: o.number }));
    expect(await fails(submitFeedback(feedbackCode(o.id), { rating: 5, issues: [], praise: [], callback: false }))).toBe("already_rated");
    expect((await feedbackContext(feedbackCode(o.id))).rated).toBe(2);
  });

  it("a table order: made by the barista, served by the waiter who took it or served it", async () => {
    const [table] = await createTables({ branchId: b1, labels: [`FS${run}`] });
    const placed = await placeQrOrder({ token: table.token, items: line(), guest: null });
    await acceptRound(waiter, placed.orderId, 1);
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, placed.orderId));
    expect(items.every((i) => i.acceptedBy === waiter.staffId)).toBe(true);
    await markPrepared(barista, placed.orderId, items.map((i) => i.id), true);
    const { id } = await submitFeedback(feedbackCode(placed.orderId), { rating: 3, issues: ["slow"], praise: [], callback: false });
    const [row] = await db.select().from(feedback).where(eq(feedback.id, id));
    expect(row.staff).toEqual([{ role: "made", name: `barista fb${run} ${b1}` }, { role: "served", name: `waiter fb${run} ${b1}` }]);
    const other = await person("waiter", b1);
    await setStatus(other, placed.orderId, "served");
    expect((await db.select().from(orders).where(eq(orders.id, placed.orderId)))[0].servedBy).toBe(other.staffId);
    const view = await getTableView(table.token, (await db.query.tables.findFirst({ where: (t, { eq: is }) => is(t.id, table.id) }))?.sessionId ?? null);
    expect(view.order && "servedBy" in view.order).toBe(false);
  });

  it("a good rating keeps the praise only; no phone, no call", async () => {
    const o = await madeOrder();
    await pay(cashier, o.id, { method: "cash", close: true });
    const { id } = await submitFeedback(feedbackCode(o.id), { rating: 5, issues: ["taste"], praise: ["taste", "staff"], callback: true });
    const [row] = await db.select().from(feedback).where(eq(feedback.id, id));
    expect(row).toMatchObject({ rating: 5, issues: [], praise: ["taste", "staff"], callback: false, phone: null });
  });

  it("refuses what doesn't fit", () => {
    expect(feedbackSchema.safeParse({ rating: 0 }).success).toBe(false);
    expect(feedbackSchema.safeParse({ rating: 6 }).success).toBe(false);
    expect(feedbackSchema.safeParse({ rating: 3, issues: ["nope"] }).success).toBe(false);
    expect(feedbackSchema.safeParse({ rating: 3, phone: "call me" }).success).toBe(false);
    expect(feedbackSchema.safeParse({ rating: 3, phone: "" }).success).toBe(true);
    expect(feedbackSchema.safeParse({ rating: 3, comment: "x".repeat(501) }).success).toBe(false);
  });
});

describe("the manager and the owner", () => {
  it("summary by area, open ones and calls; the follow-up is the branch's own", async () => {
    const before = await feedbackSummary({ branchId: b1, from: day(), to: day() });
    const o = await madeOrder();
    const { id } = await submitFeedback(feedbackCode(o.id), { rating: 1, issues: ["wrong", "clean"], praise: [], phone: "0790000000", callback: true });
    const after = await feedbackSummary({ branchId: b1, from: day(), to: day() });
    expect(after.count).toBe(before.count + 1);
    expect(after.byArea.bar).toBe(before.byArea.bar + 1);
    expect(after.byArea.place).toBe(before.byArea.place + 1);
    expect(after.open).toBe(before.open + 1);
    expect(after.callbacks).toBe(before.callbacks + 1);
    expect(after.stars[0]).toBe(before.stars[0] + 1);
    const all = await feedbackSummary({ branchId: null, from: day(), to: day() });
    expect(all.byBranch.find((b) => b.branchId === b1)?.low).toBeGreaterThan(0);

    const open = await listFeedback({ branchId: b1, from: day(), to: day(), filter: "open" });
    const mine = open.find((f) => f.id === id)!;
    expect(mine).toMatchObject({ number: o.number, place: { kind: "takeaway" } });
    expect(mine.items.length).toBe(1);
    expect((await listFeedback({ branchId: b2, from: day(), to: day() })).some((f) => f.id === id)).toBe(false);

    expect(await fails(resolveFeedback(manager2, id, "x"))).toBe("wrong_branch");
    expect(await fails(resolveFeedback(cashier, id, "x"))).toBe("role_not_allowed");
    const done = await resolveFeedback(manager, id, "called, sent a free drink");
    expect(done).toMatchObject({ status: "resolved", resolvedBy: manager.staffId, resolution: "called, sent a free drink" });
    expect((await feedbackSummary({ branchId: b1, from: day(), to: day() })).open).toBe(after.open - 1);
    expect((await listFeedback({ branchId: b1, from: day(), to: day(), filter: "open" })).some((f) => f.id === id)).toBe(false);
  });
});

describe("the guest's name", () => {
  it("is kept tidy on the order, first one wins, and staff see it", async () => {
    const [table] = await createTables({ branchId: b1, labels: [`FN${run}`] });
    const first = await placeQrOrder({ token: table.token, items: line(), guest: null, guestName: "  سارة   أحمد " });
    const session = (await db.query.tables.findFirst({ where: (t, { eq: is }) => is(t.id, table.id) }))?.sessionId ?? null;
    expect((await db.select().from(orders).where(eq(orders.id, first.orderId)))[0].guestName).toBe("سارة أحمد");
    await placeQrOrder({ token: table.token, items: line(), guest: session, guestName: "someone else" });
    expect((await db.select().from(orders).where(eq(orders.id, first.orderId)))[0].guestName).toBe("سارة أحمد");
    expect((await getTableView(table.token, session)).order?.guestName).toBe("سارة أحمد");
    await rejectRound(waiter, first.orderId, 1);
    await rejectRound(waiter, first.orderId, 2);
    const noName = await placeQrOrder({ token: (await createTables({ branchId: b1, labels: [`FX${run}`] }))[0].token, items: line(), guest: null, guestName: "   " });
    expect((await db.select().from(orders).where(eq(orders.id, noName.orderId)))[0].guestName).toBeNull();
    await rejectRound(waiter, noName.orderId, 1);
  });
});

describe("serving", () => {
  it("a waiter serves only what the barista marked ready, and never marks it ready", async () => {
    const [table] = await createTables({ branchId: b1, labels: [`SV${run}`] });
    const placed = await placeQrOrder({ token: table.token, items: line(), guest: null });
    await acceptRound(waiter, placed.orderId, 1);
    expect(await fails(setStatus(waiter, placed.orderId, "served"))).toBe("not_ready_yet");
    expect(await fails(setStatus(waiter, placed.orderId, "ready"))).toBe("barista_marks_ready");
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, placed.orderId));
    await markPrepared(barista, placed.orderId, items.map((i) => i.id), true);
    expect((await setStatus(waiter, placed.orderId, "served")).status).toBe("served");
  });

  it("a manager or cashier can still mark it ready or served (the barista screen is down)", async () => {
    const [table] = await createTables({ branchId: b1, labels: [`SM${run}`] });
    const placed = await placeQrOrder({ token: table.token, items: line(), guest: null });
    await acceptRound(waiter, placed.orderId, 1);
    expect((await setStatus(manager, placed.orderId, "served")).status).toBe("served");
  });
});
