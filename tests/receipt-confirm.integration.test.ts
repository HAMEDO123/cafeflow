/**
 * A shipment counted in by branch staff waits for the branch manager to confirm it; the goods are
 * in stock from the count on, and a corrected line moves stock by the difference (confirmTransferReceipt).
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import { branches, staff, stockItemSites, stockTransferLines, stockTransfers } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { onHandAt } from "@/server/stock";
import { confirmTransferReceipt, createTransfer, receiveTransfer, setStockLevel } from "@/server/stock-ops";
import { receiptsToConfirm, stockAlerts } from "@/server/stock-reports";

const run = Date.now().toString(36);
const code = async (p: Promise<unknown>) => ((await p.then(() => ({ code: "no error" }), (e) => e)) as { code?: string }).code;
let bakeryId: number, storeId: number, otherStore: number, itemA: number, itemB: number;
let keeper: Actor, counter: Actor, manager: Actor, otherManager: Actor, owner: Actor;
const have = async (itemId: number) => (await onHandAt(db, storeId, [itemId])).get(itemId) ?? 0;

beforeAll(async () => {
  bakeryId = (await db.select().from(branches).where(eq(branches.kind, "kitchen")))[0].id;
  const stores = await db.select().from(branches).where(eq(branches.kind, "store")).orderBy(branches.id);
  storeId = stores[2].id;
  otherStore = stores[3].id;
  const kept = await db.select({ itemId: stockItemSites.itemId }).from(stockItemSites).where(eq(stockItemSites.branchId, bakeryId));
  itemA = kept[0].itemId;
  itemB = kept[1].itemId;
  const add = async (name: string, role: "kitchen" | "stock" | "manager" | "owner", branchId: number | null) => (await db.insert(staff).values({ name: `${name} ${run}`, role, branchId, email: role === "owner" ? `rc${run}@x.local` : null }).returning())[0];
  const k = await add("rc keeper", "kitchen", bakeryId);
  const c = await add("rc counter", "stock", storeId);
  const m = await add("rc mgr", "manager", storeId);
  const m2 = await add("rc mgr2", "manager", otherStore);
  const o = await add("rc owner", "owner", null);
  keeper = { staffId: k.id, role: "kitchen", branchId: bakeryId };
  counter = { staffId: c.id, role: "stock", branchId: storeId };
  manager = { staffId: m.id, role: "manager", branchId: storeId };
  otherManager = { staffId: m2.id, role: "manager", branchId: otherStore };
  owner = { staffId: o.id, role: "owner", branchId: null };
  await setStockLevel(keeper, { itemId: itemA, qty: 200 });
  await setStockLevel(keeper, { itemId: itemB, qty: 200 });
});

const ship = (qa: number, qb: number) => createTransfer(keeper, { fromBranchId: bakeryId, toBranchId: storeId, lines: [{ itemId: itemA, qty: qa }, { itemId: itemB, qty: qb }] });
const linesOf = (id: number) => db.select().from(stockTransferLines).where(eq(stockTransferLines.transferId, id)).orderBy(stockTransferLines.id);

describe("the driver", () => {
  it("is kept on the shipment the bakery sends", async () => {
    const t = await createTransfer(keeper, { fromBranchId: bakeryId, toBranchId: storeId, lines: [{ itemId: itemA, qty: 1 }], driver: { name: " أبو أحمد ", plate: "12-34567", phone: "0791234567" } });
    expect(t).toMatchObject({ driverName: "أبو أحمد", driverPlate: "12-34567", driverPhone: "0791234567" });
    await receiveTransfer(manager, t.id);
  });
});

describe("confirming a counted-in shipment", () => {
  it("staff count it in: stock is added at once and it waits for the manager", async () => {
    const [a0, b0] = [await have(itemA), await have(itemB)];
    const t = await ship(10, 6);
    const [la, lb] = await linesOf(t.id);
    await receiveTransfer(counter, t.id, { complete: true, lines: [{ lineId: la.id, qtyReceived: 8 }, { lineId: lb.id, qtyReceived: 6 }] });
    expect(await have(itemA)).toBeCloseTo(a0 + 8, 4);
    expect(await have(itemB)).toBeCloseTo(b0 + 6, 4);
    const [row] = await db.select().from(stockTransfers).where(eq(stockTransfers.id, t.id));
    expect(row).toMatchObject({ status: "received", confirmedAt: null });
    expect((await receiptsToConfirm(storeId)).map((x) => x.id)).toContain(t.id);
    expect((await stockAlerts(storeId)).receiptsToConfirm).toContainEqual(expect.objectContaining({ id: t.id, short: 1 }));

    // Only this branch's manager confirms; the owner and the counter can't.
    expect(await code(confirmTransferReceipt(otherManager, t.id))).toBe("wrong_branch");
    expect(await code(confirmTransferReceipt(owner, t.id))).toBe("role_not_allowed");
    expect(await code(confirmTransferReceipt(counter, t.id))).toBe("role_not_allowed");

    // The manager finds 9 of A (not 8) and confirms: stock moves by +1.
    await confirmTransferReceipt(manager, t.id, { lines: [{ lineId: la.id, qtyReceived: 9 }] });
    expect(await have(itemA)).toBeCloseTo(a0 + 9, 4);
    expect(await have(itemB)).toBeCloseTo(b0 + 6, 4);
    const [after] = await db.select().from(stockTransfers).where(eq(stockTransfers.id, t.id));
    expect(after.confirmedBy).toBe(manager.staffId);
    expect((await linesOf(t.id))[0].qtyReceived).toBe(9);
    expect((await receiptsToConfirm(storeId)).map((x) => x.id)).not.toContain(t.id);
    expect(await code(confirmTransferReceipt(manager, t.id))).toBe("receipt_already_confirmed");
  });

  it("a correction down takes the difference back out", async () => {
    const a0 = await have(itemA);
    const t = await ship(5, 1);
    const [la, lb] = await linesOf(t.id);
    await receiveTransfer(counter, t.id, { complete: true, lines: [{ lineId: la.id, qtyReceived: 5 }, { lineId: lb.id, qtyReceived: 1 }] });
    await confirmTransferReceipt(manager, t.id, { lines: [{ lineId: la.id, qtyReceived: 3 }] });
    expect(await have(itemA)).toBeCloseTo(a0 + 3, 4);
  });

  it("a manager receiving it themselves needs no second confirmation; a shipment still on the way can't be confirmed", async () => {
    const t = await ship(2, 2);
    expect(await code(confirmTransferReceipt(manager, t.id))).toBe("transfer_not_received");
    await receiveTransfer(manager, t.id);
    const [row] = await db.select().from(stockTransfers).where(eq(stockTransfers.id, t.id));
    expect(row.confirmedBy).toBe(manager.staffId);
    expect((await receiptsToConfirm(storeId)).map((x) => x.id)).not.toContain(t.id);
  });
});
