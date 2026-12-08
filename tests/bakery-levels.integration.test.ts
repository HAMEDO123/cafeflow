/**
 * The central bakery's stock keeper sets quantities (src/server/stock-ops.ts setStockLevel): the
 * difference is booked as a count adjustment, the screens' list follows, other sites can't do it.
 */
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import { branches, staff, stockItemSites, stockMovements } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { onHandAt } from "@/server/stock";
import { setStockLevel } from "@/server/stock-ops";
import { bakeryStock } from "@/server/stock-reports";

const run = Date.now().toString(36);
const fails = async (p: Promise<unknown>) => ((await p.then(() => ({ code: "no error" }), (e) => e)) as { code?: string }).code;
let bakeryId: number, storeId: number, itemId: number;
let keeper: Actor, storeManager: Actor;

beforeAll(async () => {
  bakeryId = (await db.select().from(branches).where(eq(branches.kind, "kitchen")))[0].id;
  storeId = (await db.select().from(branches).where(eq(branches.kind, "store")).orderBy(branches.id))[0].id;
  itemId = (await db.select().from(stockItemSites).where(eq(stockItemSites.branchId, bakeryId)).limit(1))[0].itemId;
  const [k] = await db.insert(staff).values({ name: `keeper ${run}`, role: "kitchen", branchId: bakeryId }).returning();
  const [m] = await db.insert(staff).values({ name: `manager ${run}`, role: "manager", branchId: storeId }).returning();
  keeper = { staffId: k.id, role: "kitchen", branchId: bakeryId };
  storeManager = { staffId: m.id, role: "manager", branchId: storeId };
});

const onHand = async () => (await onHandAt(db, bakeryId, [itemId])).get(itemId) ?? 0;

describe("the bakery's stock", () => {
  it("sets the quantity up and down; the difference is a count adjustment by the keeper", async () => {
    expect((await setStockLevel(keeper, { itemId, qty: 40 })).onHand).toBe(40);
    expect(await onHand()).toBe(40);
    await setStockLevel(keeper, { itemId, qty: 12 });
    expect(await onHand()).toBe(12);
    const moves = await db.select().from(stockMovements).where(and(eq(stockMovements.itemId, itemId), eq(stockMovements.branchId, bakeryId), eq(stockMovements.refType, "stock_level"), eq(stockMovements.staffId, keeper.staffId)));
    expect(moves.length).toBeGreaterThanOrEqual(2);
    expect(moves.every((m) => m.type === "count_adjust")).toBe(true);
    const same = await setStockLevel(keeper, { itemId, qty: 12 });
    expect(same.onHand).toBe(12);
    await setStockLevel(keeper, { itemId, qty: 0 });
    const row = (await bakeryStock()).rows.find((r) => r.itemId === itemId);
    expect(row).toMatchObject({ onHand: 0, level: "out" });
  });

  it("only at the bakery, never below zero", async () => {
    expect(await fails(setStockLevel(storeManager, { itemId, qty: 5 }))).toBe("not_bakery");
    expect(await fails(setStockLevel(keeper, { itemId, qty: -1 }))).toBe("invalid_quantity");
    expect(await fails(setStockLevel({ ...keeper, role: "waiter" }, { itemId, qty: 1 }))).toBe("role_not_allowed");
  });
});
