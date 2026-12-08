/**
 * Every QR code belongs to one branch: its orders, calls and money never reach another one, and no
 * one signed in at another branch can touch them (cafeflow_test). All branches have the same table
 * numbers on purpose.
 */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import { branches, orders, productSizes, products, staff, tables, waiterCalls } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { createTables, newTableToken, tablesOverview } from "@/server/admin-tables";
import { subscribe, type StampedEvent } from "@/server/bus";
import { createCall, listOpenCalls, markCallDone } from "@/server/calls";
import { acceptRound, addItems, clearTable, createPosOrder, getOrder, listOrders, pay, placeQrOrder, refund, rejectRound, setStatus, voidItem, getTableView } from "@/server/orders";
import { getOpenShift, openShift } from "@/server/shifts";
import { listTablesWithStatus } from "@/server/tables";

const run = Date.now().toString(36);
const label = `Q${run}`;
const fails = async (p: Promise<unknown>) => ((await p.then(() => ({ code: "no error" }), (e) => e)) as { code?: string }).code;
const dbFails = async (p: Promise<unknown>) => {
  const e = (await p.then(() => null, (x) => x)) as { code?: string; cause?: { code?: string } } | null;
  return e?.code ?? e?.cause?.code ?? "no error";
};
type Site = { id: number; tableId: number; token: string; waiter: Actor; cashier: Actor };
const sites: Site[] = [];
let item: { productId: number; sizeId: number };

beforeAll(async () => {
  const stores = await db.select().from(branches).where(eq(branches.kind, "store")).orderBy(branches.id);
  expect(stores.length).toBeGreaterThanOrEqual(8);
  for (const b of stores) {
    const [t] = await createTables({ branchId: b.id, labels: [label] });
    const people = await db
      .insert(staff)
      .values([
        { name: `w ${run} ${b.id}`, role: "waiter", branchId: b.id },
        { name: `c ${run} ${b.id}`, role: "cashier", branchId: b.id },
      ])
      .returning();
    sites.push({ id: b.id, tableId: t.id, token: t.token, waiter: { staffId: people[0].id, role: "waiter", branchId: b.id }, cashier: { staffId: people[1].id, role: "cashier", branchId: b.id } });
  }
  // A product without required options, to order anywhere.
  const rows = await db.select({ productId: products.id, sizeId: productSizes.id }).from(products).innerJoin(productSizes, eq(productSizes.productId, products.id)).orderBy(products.id);
  for (const r of rows) {
    const ok = await placeQrOrder({ token: sites[0].token, items: [{ productId: r.productId, sizeId: r.sizeId, qty: 1, optionIds: [] }] }).then(
      (o) => o,
      () => null,
    );
    if (!ok) continue;
    item = r;
    await rejectRound(sites[0].waiter, ok.orderId, 1, "setup");
    await clearTable(sites[0].waiter, sites[0].tableId);
    break;
  }
  expect(item).toBeDefined();
});

const line = () => [{ productId: item.productId, sizeId: item.sizeId, qty: 1, optionIds: [] }];
const uniq = <T>(x: T[]) => [...new Set(x)];

describe("the same table number at every branch", () => {
  const placed: { site: Site; orderId: string; events: StampedEvent[] }[] = [];

  it("has a different code at each branch", () => {
    expect(uniq(sites.map((s) => s.token))).toHaveLength(sites.length);
    expect(uniq(sites.map((s) => s.tableId))).toHaveLength(sites.length);
  });

  it("each code opens its own branch and its order is written there", async () => {
    for (const site of sites) {
      const view = await getTableView(site.token);
      expect(view).toMatchObject({ branch: { id: site.id }, table: { id: site.tableId, branchId: site.id, label } });
      const events: StampedEvent[] = [];
      const stop = subscribe((e) => events.push(e));
      const o = await placeQrOrder({ token: site.token, items: line() });
      stop();
      expect(await getOrder(o.orderId)).toMatchObject({ branchId: site.id, tableId: site.tableId, tableLabel: label, source: "qr" });
      placed.push({ site, orderId: o.orderId, events });
    }
  });

  it("only that branch is told about it", () => {
    for (const { site, orderId, events } of placed) {
      expect(events.some((e) => e.type === "order.created" && e.orderId === orderId)).toBe(true);
      expect(uniq(events.map((e) => e.branchId))).toEqual([site.id]);
    }
  });

  it("only that branch's POS and waiter lists show it", async () => {
    for (const site of sites) {
      const list = await listOrders({ branchId: site.id });
      const ours = placed.filter((p) => list.some((o) => o.id === p.orderId));
      expect(ours.map((p) => p.site.id)).toEqual([site.id]);
      expect(uniq(list.map((o) => o.branchId))).toEqual([site.id]);
      const board = await listTablesWithStatus(site.id);
      expect(uniq(board.map((t) => t.branchId))).toEqual([site.id]);
      expect(board.filter((t) => t.label === label).map((t) => [t.id, t.order?.id])).toEqual([[site.tableId, placed.find((p) => p.site === site)!.orderId]]);
    }
  });

  it("nobody at another branch can see or touch it, whatever they send", async () => {
    for (const { site, orderId } of placed) {
      const order = await getOrder(orderId);
      for (const other of sites.filter((s) => s !== site)) {
        for (const actor of [other.waiter, other.cashier, { ...other.cashier, role: "manager" } as Actor]) {
          expect(await fails(getOrder(orderId, actor))).toBe("wrong_branch");
          expect(await fails(acceptRound(actor, orderId, 1))).toBe("wrong_branch");
          expect(await fails(rejectRound(actor, orderId, 1, "x"))).toBe("wrong_branch");
          expect(await fails(setStatus(actor, orderId, "ready"))).not.toBe("no error");
          expect(await fails(addItems(actor, orderId, line()))).not.toBe("no error");
          expect(await fails(voidItem(actor, orderId, order.items[0].id, "x"))).not.toBe("no error");
          expect(await fails(clearTable(actor, site.tableId))).toBe("wrong_branch");
        }
      }
      // nothing changed
      expect(await getOrder(orderId)).toMatchObject({ status: "pending", total: order.total, branchId: site.id });
    }
  }, 60_000);

  it("its own branch accepts and is paid; another branch's shift can't take the money", async () => {
    const [a, b] = sites;
    const mine = placed.find((p) => p.site === a)!;
    await acceptRound(a.waiter, mine.orderId, 1);
    const order = await getOrder(mine.orderId);
    await openShift(b.cashier, { openingCash: 0 });
    expect(await fails(pay(b.cashier, mine.orderId, { method: "cash", amount: order.total, tendered: order.total }))).toBe("wrong_branch");
    await openShift(a.cashier, { openingCash: 0 });
    await pay(a.cashier, mine.orderId, { method: "cash", amount: order.total, tendered: order.total });
    expect(await fails(refund(b.cashier, mine.orderId, { amount: 1 }))).toBe("wrong_branch");
    expect(await getOrder(mine.orderId)).toMatchObject({ paymentStatus: "paid", branchId: a.id });
    const shift = await getOpenShift(a.cashier.staffId);
    expect((await getOrder(mine.orderId)).payments.map((p) => p.shiftId)).toEqual([shift!.id]);
  });

  it("calling the waiter rings at that branch only", async () => {
    for (const { site } of placed) {
      const [t] = await db.select().from(tables).where(eq(tables.id, site.tableId));
      const events: StampedEvent[] = [];
      const stop = subscribe((e) => events.push(e));
      const { call } = await createCall(site.token, "waiter", t.sessionId);
      stop();
      expect(events.map((e) => [e.type, e.branchId])).toEqual([["call.created", site.id]]);
      for (const s of sites) expect((await listOpenCalls(s.id)).some((c) => c.id === call.id)).toBe(s === site);
      const other = sites.find((s) => s !== site)!;
      expect(await fails(markCallDone(other.waiter, call.id))).toBe("wrong_branch");
      await markCallDone(site.waiter, call.id);
    }
    expect(await db.select().from(waiterCalls).where(and(eq(waiterCalls.tableId, sites[0].tableId), eq(waiterCalls.status, "open")))).toHaveLength(0);
  });

  it("a cashier can't sell on another branch's table", async () => {
    const [a, b] = sites;
    expect(await fails(createPosOrder(a.cashier, { type: "dine_in", tableId: b.tableId, items: line() }))).toBe("table_not_found");
    // the branch in the request is ignored for someone who belongs to one
    const o = await createPosOrder(a.cashier, { type: "takeaway", items: line(), branchId: b.id });
    expect(o.branchId).toBe(a.id);
  });

  it("a code that isn't ours opens nothing", async () => {
    expect(await fails(getTableView(newTableToken()))).toBe("table_not_found");
    expect(await fails(placeQrOrder({ token: newTableToken(), items: line() }))).toBe("table_not_found");
    expect(await fails(placeQrOrder({ token: "", items: line() }))).toBe("table_not_found");
  });
});

describe("the database itself refuses", () => {
  it("an order at one branch on another branch's table", async () => {
    const [a, b] = sites;
    const row = { id: randomUUID(), branchId: a.id, number: 90_000, businessDate: "2020-01-01", source: "qr" as const, type: "dine_in" as const, status: "pending" as const, tableId: b.tableId };
    expect(await dbFails(db.insert(orders).values(row))).toBe("23503");
    expect(await dbFails(db.update(orders).set({ tableId: b.tableId }).where(and(eq(orders.branchId, a.id), eq(orders.tableId, a.tableId))))).toBe("23503");
  });
  it("moving a table (its printed code) or an order to another branch", async () => {
    const [a, b] = sites;
    expect(await dbFails(db.update(tables).set({ branchId: b.id }).where(eq(tables.id, a.tableId)))).toBe("23514");
    expect(await dbFails(db.update(orders).set({ branchId: b.id }).where(eq(orders.tableId, a.tableId)))).toBe("23514");
  });
});

describe("codes per branch", () => {
  it("the overview counts each branch's own; the bakery gets none", async () => {
    const list = await tablesOverview();
    expect(list.map((x) => x.id).sort()).toEqual(sites.map((s) => s.id).sort());
    for (const x of list) expect(x).toMatchObject({ tables: expect.any(Number), waiters: expect.any(Number) });
    expect(list.every((x) => x.tables > 0)).toBe(true);
    const [bakery] = await db.select().from(branches).where(eq(branches.kind, "kitchen"));
    expect(await fails(createTables({ branchId: bakery.id, labels: ["1"] }))).toBe("invalid_input");
    expect(await fails(createTables({ branchId: 999_999, labels: ["1"] }))).toBe("invalid_input");
  });
});
