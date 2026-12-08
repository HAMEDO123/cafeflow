/**
 * Branch managers order from the central bakery; the bakery sends; the owner only follows
 * (src/server/stock-orders.ts, createTransfer in stock-ops.ts).
 */
import { and, eq, notInArray } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import { branches, staff, stockItems, stockItemSites, stockOrders } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { cancelStockOrder, declineStockOrder, listStockOrders, openOrderPlan, placeStockOrder } from "@/server/stock-orders";
import { cancelTransfer, createTransfer, recordWaste, setStockLevel } from "@/server/stock-ops";

const run = Date.now().toString(36);
const fails = async (p: Promise<unknown>) => ((await p.then(() => ({ code: "no error" }), (e) => e)) as { code?: string }).code;
let bakeryId: number, storeId: number, itemId: number, otherItem: number, notAtBakery: number;
let manager: Actor, keeper: Actor, owner: Actor;

beforeAll(async () => {
  bakeryId = (await db.select().from(branches).where(eq(branches.kind, "kitchen")))[0].id;
  storeId = (await db.select().from(branches).where(eq(branches.kind, "store")).orderBy(branches.id))[1].id;
  const kept = await db.select({ itemId: stockItemSites.itemId }).from(stockItemSites).where(eq(stockItemSites.branchId, bakeryId));
  itemId = kept[kept.length - 1].itemId;
  otherItem = kept[kept.length - 2].itemId;
  notAtBakery = (await db.select({ id: stockItems.id }).from(stockItems).where(notInArray(stockItems.id, kept.map((k) => k.itemId))).limit(1))[0]?.id ?? 0;
  const [m] = await db.insert(staff).values({ name: `mgr ${run}`, role: "manager", branchId: storeId }).returning();
  const [k] = await db.insert(staff).values({ name: `keeper ${run}`, role: "kitchen", branchId: bakeryId }).returning();
  const [o] = await db.insert(staff).values({ name: `owner ${run}`, role: "owner", email: `o${run}@x.local` }).returning();
  manager = { staffId: m.id, role: "manager", branchId: storeId };
  keeper = { staffId: k.id, role: "kitchen", branchId: bakeryId };
  owner = { staffId: o.id, role: "owner", branchId: null };
  await setStockLevel(keeper, { itemId, qty: 100 });
  await setStockLevel(keeper, { itemId: otherItem, qty: 100 });
});

describe("ordering from the bakery", () => {
  it("the manager orders; the bakery's send list has it; sending marks it sent", async () => {
    const order = await placeStockOrder(manager, { lines: [{ itemId, qty: 6 }, { itemId, qty: 4 }], note: " for tomorrow " });
    expect(order).toMatchObject({ branchId: storeId, status: "open", note: "for tomorrow" });
    const listed = (await listStockOrders({ branchId: storeId, status: "open" })).find((o) => o.id === order.id)!;
    expect(listed.lines).toEqual([expect.objectContaining({ itemId, qty: 10 })]);
    expect((await openOrderPlan()).find((p) => p.branchId === storeId)?.lines).toContainEqual({ itemId, need: 10 });

    const transfer = await createTransfer(keeper, { fromBranchId: bakeryId, toBranchId: storeId, lines: [{ itemId, qty: 10 }] });
    const [after] = await db.select().from(stockOrders).where(eq(stockOrders.id, order.id));
    expect(after).toMatchObject({ status: "sent", transferId: transfer.id, sentBy: keeper.staffId });
    expect((await openOrderPlan()).find((p) => p.branchId === storeId)).toBeUndefined();
  });

  it("no ordering more than the bakery has right now", async () => {
    await setStockLevel(keeper, { itemId, qty: 6 });
    expect(await fails(placeStockOrder(manager, { lines: [{ itemId, qty: 16 }] }))).toBe("more_than_bakery_has");
    expect(await fails(placeStockOrder(manager, { lines: [{ itemId, qty: 4 }, { itemId, qty: 3 }] }))).toBe("more_than_bakery_has"); // 7 in all
    const ok = await placeStockOrder(manager, { lines: [{ itemId, qty: 6 }] });
    await cancelStockOrder(manager, ok.id);
    await setStockLevel(keeper, { itemId, qty: 100 });
  });

  it("the manager can cancel until the bakery sends it", async () => {
    const order = await placeStockOrder(manager, { lines: [{ itemId, qty: 2 }] });
    expect((await cancelStockOrder(manager, order.id)).status).toBe("cancelled");
    expect(await fails(cancelStockOrder(manager, order.id))).toBe("stock_order_sent");
  });

  it("only branch managers order, and only what the bakery keeps", async () => {
    expect(await fails(placeStockOrder(owner, { lines: [{ itemId, qty: 1 }] }))).toBe("role_not_allowed");
    expect(await fails(placeStockOrder(keeper, { lines: [{ itemId, qty: 1 }] }))).toBe("role_not_allowed");
    if (notAtBakery) expect(await fails(placeStockOrder(manager, { lines: [{ itemId: notAtBakery, qty: 1 }] }))).toBe("not_at_bakery");
    const other = await placeStockOrder(manager, { lines: [{ itemId, qty: 1 }] });
    const [m2] = await db.insert(staff).values({ name: `mgr2 ${run}`, role: "manager", branchId: (await db.select().from(branches).where(and(eq(branches.kind, "store"))).orderBy(branches.id))[2].id }).returning();
    expect(await fails(cancelStockOrder({ staffId: m2.id, role: "manager", branchId: m2.branchId }, other.id))).toBe("wrong_branch");
    await cancelStockOrder(manager, other.id);
  });
});

describe("the bakery answers each request", () => {
  it("sending one request leaves the branch's other request open", async () => {
    const a = await placeStockOrder(manager, { lines: [{ itemId, qty: 1 }] });
    const b = await placeStockOrder(manager, { lines: [{ itemId, qty: 2 }] });
    await createTransfer(keeper, { fromBranchId: bakeryId, toBranchId: storeId, lines: [{ itemId, qty: 1 }], orderIds: [a.id] });
    const rows = await db.select().from(stockOrders).where(eq(stockOrders.branchId, storeId));
    expect(rows.find((r) => r.id === a.id)?.status).toBe("sent");
    expect(rows.find((r) => r.id === b.id)?.status).toBe("open");
    await cancelStockOrder(manager, b.id);
  });

  it("can't send it: says why, the branch sees it; only the bakery answers", async () => {
    const o = await placeStockOrder(manager, { lines: [{ itemId, qty: 3 }] });
    expect(await fails(declineStockOrder(manager, o.id, "x"))).toBe("role_not_allowed");
    expect(await fails(declineStockOrder(keeper, o.id, "   "))).toBe("reply_required");
    const done = await declineStockOrder(keeper, o.id, " finished for today ");
    expect(done).toMatchObject({ status: "cancelled", reply: "finished for today", sentBy: keeper.staffId });
    expect((await listStockOrders({ branchId: storeId, status: "cancelled" })).find((x) => x.id === o.id)?.reply).toBe("finished for today");
    expect(await fails(declineStockOrder(keeper, o.id, "again"))).toBe("stock_order_sent");
  });
});

describe("orders and sends stay true", () => {
  it("open orders together can't ask for more than the bakery has", async () => {
    await setStockLevel(keeper, { itemId, qty: 10 });
    const a = await placeStockOrder(manager, { lines: [{ itemId, qty: 6 }] });
    expect(await fails(placeStockOrder(manager, { lines: [{ itemId, qty: 5 }] }))).toBe("more_than_bakery_has"); // 6 already asked for
    const b = await placeStockOrder(manager, { lines: [{ itemId, qty: 4 }] });
    await cancelStockOrder(manager, a.id);
    await cancelStockOrder(manager, b.id);
    await setStockLevel(keeper, { itemId, qty: 100 });
  });

  it("a send from the Send tab only fulfils the orders it covers", async () => {
    const mine = await placeStockOrder(manager, { lines: [{ itemId, qty: 2 }] });
    const unrelated = await createTransfer(keeper, { fromBranchId: bakeryId, toBranchId: storeId, lines: [{ itemId: otherItem, qty: 1 }] });
    expect((await db.select().from(stockOrders).where(eq(stockOrders.id, mine.id)))[0].status).toBe("open");
    const covering = await createTransfer(keeper, { fromBranchId: bakeryId, toBranchId: storeId, lines: [{ itemId, qty: 2 }] });
    expect((await db.select().from(stockOrders).where(eq(stockOrders.id, mine.id)))[0]).toMatchObject({ status: "sent", transferId: covering.id });
    // cancelling that transfer puts the order back: the branch still needs it
    await cancelTransfer(keeper, covering.id);
    expect((await db.select().from(stockOrders).where(eq(stockOrders.id, mine.id)))[0]).toMatchObject({ status: "open", transferId: null });
    await cancelTransfer(keeper, unrelated.id);
    await cancelStockOrder(manager, mine.id);
  });

  it("a request cancelled meanwhile isn't sent; nobody sends more than they have", async () => {
    const o = await placeStockOrder(manager, { lines: [{ itemId, qty: 2 }] });
    await cancelStockOrder(manager, o.id);
    await setStockLevel(keeper, { itemId, qty: 100 });
    expect(await fails(createTransfer(keeper, { fromBranchId: bakeryId, toBranchId: storeId, lines: [{ itemId, qty: 2 }], orderIds: [o.id] }))).toBe("stock_order_not_open");
    expect(await fails(createTransfer(keeper, { fromBranchId: bakeryId, toBranchId: storeId, lines: [{ itemId, qty: 101 }] }))).toBe("more_than_you_have");
    const [left] = await db.select().from(stockOrders).where(eq(stockOrders.id, o.id));
    expect(left.status).toBe("cancelled");
  });
});

describe("the owner only follows", () => {
  it("can't send, waste or set stock", async () => {
    expect(await fails(createTransfer(owner, { fromBranchId: bakeryId, toBranchId: storeId, lines: [{ itemId, qty: 1 }] }))).toBe("owner_monitor_only");
    expect(await fails(recordWaste(owner, { branchId: bakeryId, itemId, qty: 1, reason: "other" }))).toBe("owner_monitor_only");
    expect(await fails(setStockLevel(owner, { itemId, qty: 1 }))).toBe("owner_monitor_only");
  });
});
