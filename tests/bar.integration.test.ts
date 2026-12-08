/**
 * The barista's screen: what is on it, ticking items, ready, taking back, and who may (cafeflow_test).
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import { branches, orderItems, orders, productSizes, products, staff } from "@/db/schema";
import { MAIN_PORTAL, portalRole, portalsOf } from "@/lib/portals";
import type { Actor } from "@/server/actor";
import { createTables } from "@/server/admin-tables";
import { barBoard } from "@/server/bar";
import { subscribe, type StampedEvent } from "@/server/bus";
import { acceptRound, addItems, clearTable, createPosOrder, getOrder, markPrepared, pay, placeQrOrder, rejectRound, setStatus, voidItem } from "@/server/orders";
import { openShift } from "@/server/shifts";

const run = Date.now().toString(36);
const fails = async (p: Promise<unknown>) => ((await p.then(() => ({ code: "no error" }), (e) => e)) as { code?: string }).code;
let b1: number, b2: number;
let barista: Actor, other: Actor, waiter: Actor, cashier: Actor, manager: Actor;
const items: { productId: number; sizeId: number }[] = [];
const line = (n = 1) => items.slice(0, n).map((i) => ({ ...i, qty: 1, optionIds: [] }));
const person = async (role: "barista" | "waiter" | "cashier" | "manager", branchId: number): Promise<Actor> => {
  const [s] = await db.insert(staff).values({ name: `${role} ${run} ${branchId}`, role, branchId }).returning();
  return { staffId: s.id, role, branchId };
};
let n = 0;
const table = async (branchId = b1) => (await createTables({ branchId, labels: [`B${run}${++n}`] }))[0];
/** A guest's order, accepted by the waiter. */
const accepted = async (count = 2) => {
  const t = await table();
  const o = await placeQrOrder({ token: t.token, items: line(count) });
  await acceptRound(waiter, o.orderId, 1);
  return { id: o.orderId, table: t, itemIds: (await getOrder(o.orderId)).items.map((i) => i.id), session: o.session };
};
const onBoard = async (id: string, actor = barista) => (await barBoard(actor)).orders.find((o) => o.id === id);

beforeAll(async () => {
  const stores = await db.select().from(branches).where(eq(branches.kind, "store")).orderBy(branches.id).limit(2);
  [b1, b2] = stores.map((b) => b.id);
  barista = await person("barista", b1);
  other = await person("barista", b2);
  waiter = await person("waiter", b1);
  cashier = await person("cashier", b1);
  manager = await person("manager", b1);
  const rows = await db.select({ productId: products.id, sizeId: productSizes.id }).from(products).innerJoin(productSizes, eq(productSizes.productId, products.id)).orderBy(products.id).limit(60);
  for (const r of rows) {
    if (items.length === 2) break;
    if (items.some((i) => i.productId === r.productId)) continue;
    const t = await table();
    const ok = await placeQrOrder({ token: t.token, items: [{ ...r, qty: 1, optionIds: [] }] }).catch(() => null);
    if (!ok) continue;
    items.push(r);
    await rejectRound(waiter, ok.orderId, 1, "setup");
  }
  expect(items).toHaveLength(2);
});

describe("portal", () => {
  it("a barista has the bar portal only; others get it as an extra, with a barista's authority", () => {
    expect(MAIN_PORTAL.barista).toBe("bar");
    expect(portalsOf("barista", [])).toEqual(["bar"]);
    expect(portalsOf("waiter", ["bar"])).toEqual(["waiter", "bar"]);
    expect(portalRole("bar", "waiter")).toBe("barista");
    expect(portalRole("bar", "manager")).toBe("barista");
  });
});

describe("the board", () => {
  it("shows what was accepted, not what still waits for the waiter; nothing of another branch", async () => {
    const t = await table();
    const o = await placeQrOrder({ token: t.token, items: line(2) });
    expect(await onBoard(o.orderId)).toBeUndefined();
    await acceptRound(waiter, o.orderId, 1);
    expect(await onBoard(o.orderId)).toMatchObject({ table: t.label, status: "accepted", source: "qr" });
    expect((await onBoard(o.orderId))!.items).toHaveLength(2);
    expect(await onBoard(o.orderId, other)).toBeUndefined();
  });

  it("oldest first, and leaves out cancelled orders and voided items", async () => {
    const a = await accepted();
    const b = await accepted();
    const ids = (await barBoard(barista)).orders.map((o) => o.id);
    expect(ids.indexOf(a.id)).toBeLessThan(ids.indexOf(b.id));
    await voidItem(manager, b.id, b.itemIds[0], "x");
    expect((await onBoard(b.id))!.items.map((i) => i.id)).toEqual([b.itemIds[1]]);
    await setStatus(manager, b.id, "cancelled");
    expect(await onBoard(b.id)).toBeUndefined();
  });

  it("forgets what nobody ticked for hours", async () => {
    const a = await accepted();
    await db.update(orderItems).set({ acceptedAt: new Date(Date.now() - 4 * 3600_000) }).where(eq(orderItems.orderId, a.id));
    expect(await onBoard(a.id)).toBeUndefined();
  });
});

describe("making", () => {
  it("item by item; the last one makes the order ready, live", async () => {
    const o = await accepted();
    const events: StampedEvent[] = [];
    const stop = subscribe((e) => events.push(e));
    expect(await markPrepared(barista, o.id, [o.itemIds[0]], true)).toEqual({ ready: false });
    expect((await getOrder(o.id)).status).toBe("accepted");
    expect((await onBoard(o.id))!.items.map((i) => !!i.preparedAt)).toEqual([true, false]);
    expect(await markPrepared(barista, o.id, [o.itemIds[1]], true)).toEqual({ ready: true });
    stop();
    expect((await getOrder(o.id)).status).toBe("ready");
    expect(await onBoard(o.id)).toBeUndefined();
    expect(events.map((e) => [e.type, "reason" in e && e.reason, "allMade" in e && e.allMade, "status" in e && e.status, e.branchId])).toEqual([
      ["order.updated", "prepared", false, "accepted", b1],
      ["order.updated", "prepared", true, "ready", b1],
    ]);
    expect((await barBoard(barista)).done[0]).toMatchObject({ id: o.id, itemIds: o.itemIds });
    expect((await barBoard(barista)).today.made).toBeGreaterThan(0);
  });

  it("twice is once; taking it back returns it to the board and the guest to “preparing”", async () => {
    const o = await accepted();
    await Promise.all([markPrepared(barista, o.id, o.itemIds, true), markPrepared(barista, o.id, o.itemIds, true)]);
    expect((await getOrder(o.id)).status).toBe("ready");
    await markPrepared(barista, o.id, o.itemIds, false);
    expect((await getOrder(o.id)).status).toBe("accepted");
    expect((await onBoard(o.id))!.items.every((i) => !i.preparedAt)).toBe(true);
  });

  it("an added round comes back alone to make", async () => {
    const o = await accepted(1);
    await markPrepared(barista, o.id, o.itemIds, true);
    await addItems(waiter, o.id, line(2).slice(1));
    const card = (await onBoard(o.id))!;
    expect(card.status).toBe("accepted");
    expect(card.items.filter((i) => !i.preparedAt)).toHaveLength(1);
  });

  it("ready or served from the till, and clearing the table, also empty the board; the waiter waits for the barista", async () => {
    const a = await accepted();
    expect(await fails(setStatus(waiter, a.id, "ready"))).toBe("barista_marks_ready");
    expect(await fails(setStatus(waiter, a.id, "served"))).toBe("not_ready_yet");
    await setStatus(cashier, a.id, "ready");
    expect(await onBoard(a.id)).toBeUndefined();
    const b = await accepted();
    await setStatus(cashier, b.id, "served");
    expect(await onBoard(b.id)).toBeUndefined();
    await markPrepared(barista, b.id, [b.itemIds[0]], false); // remade
    expect((await getOrder(b.id)).status).toBe("served");
    expect((await onBoard(b.id))!.items.filter((i) => !i.preparedAt)).toHaveLength(1);
  });

  it("paid first (takeaway, or a guest who pays early) stays until it is made", async () => {
    await openShift(cashier, { openingCash: 0 });
    const o = await createPosOrder(cashier, { type: "takeaway", items: line(2) });
    await pay(cashier, o.id, { method: "cash", amount: o.total, tendered: o.total, close: true });
    expect((await getOrder(o.id)).status).toBe("closed");
    const card = (await onBoard(o.id))!;
    expect(card).toMatchObject({ type: "takeaway", status: "closed" });
    const events: StampedEvent[] = [];
    const stop = subscribe((e) => events.push(e));
    await markPrepared(barista, o.id, card.items.map((i) => i.id), true);
    stop();
    expect((await getOrder(o.id)).status).toBe("closed");
    expect(events).toContainEqual(expect.objectContaining({ reason: "prepared", allMade: true, tableId: null }));
    expect(await onBoard(o.id)).toBeUndefined();

    const q = await accepted();
    const due = (await getOrder(q.id)).total;
    await pay(cashier, q.id, { method: "cash", amount: due, tendered: due, close: true });
    expect(await onBoard(q.id)).toBeDefined();
    await clearTable(waiter, q.table.id);
  });
});

describe("who may", () => {
  it("a barista of another branch can't, and a barista can't do anything else with an order", async () => {
    const o = await accepted();
    expect(await fails(markPrepared(other, o.id, o.itemIds, true))).toBe("wrong_branch");
    expect(await fails(barBoard({ ...barista, branchId: null }))).toBe("wrong_branch");
    for (const p of [setStatus(barista, o.id, "served"), setStatus(barista, o.id, "cancelled"), voidItem(barista, o.id, o.itemIds[0], "x"), addItems(barista, o.id, line()), pay(barista, o.id, { method: "cash", amount: 1, tendered: 1 }), clearTable(barista, o.table.id), acceptRound(barista, o.id, 1), createPosOrder(barista, { type: "takeaway", items: line() })])
      expect(await fails(p)).toBe("role_not_allowed");
    expect((await getOrder(o.id)).status).toBe("accepted");
    expect(await fails(markPrepared({ ...barista, role: "stock" }, o.id, o.itemIds, true))).toBe("role_not_allowed");
  });

  it("items of another order are ignored, and a cancelled order has nothing to make", async () => {
    const a = await accepted();
    const b = await accepted();
    await markPrepared(barista, a.id, b.itemIds, true);
    expect((await getOrder(b.id)).status).toBe("accepted");
    expect((await onBoard(b.id))!.items.every((i) => !i.preparedAt)).toBe(true);
    await setStatus(manager, b.id, "cancelled");
    expect(await fails(markPrepared(barista, b.id, b.itemIds, true))).toBe("order_not_open");
    const [row] = await db.select().from(orders).where(eq(orders.id, b.id));
    expect(row.status).toBe("cancelled");
  });
});
