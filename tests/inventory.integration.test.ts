/**
 * Recipes and inventory against a real Postgres (cafeflow_test, seeded with the inventory seed).
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { portalRole, portalsOf } from "@/lib/portals";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import {
  branches,
  optionGroups,
  options,
  products,
  productSizes,
  productStockOut,
  saleDeductions,
  stockBatches,
  stockItems,
  stockMovements,
  storageLocations,
  staff,
  tempAlerts,
} from "@/db/schema";
import type { Actor } from "@/server/actor";
import { subscribe, type StampedEvent } from "@/server/bus";
import { AppError } from "@/server/errors";
import { getMenu, getStoreBranch, listBranches } from "@/server/menu";
import { createPosOrder, setStatus, voidItem } from "@/server/orders";
import { deductSaleItems, onHandAt, reconcileSaleDeductions } from "@/server/stock";
import { getRecipe, listRecipeProducts } from "@/server/stock-admin";
import { approveCount, countSheet, createTransfer, logTemperature, produce, receiveStock, receiveTransfer, recordWaste, rejectCount, resolveTempAlert, submitCount } from "@/server/stock-ops";
import { dispatchPlan, fridgesView, inventoryItems, listMovements, stockAlerts } from "@/server/stock-reports";

let midtown: number;
let hilltop: number;
let bakery: number;
let owner: Actor;
let manager: Actor;
let cashier: Actor;
let waiter: Actor;
let kitchen: Actor;
const item = new Map<string, number>();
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

const qtyAt = async (branchId: number, code: string) => (await onHandAt(db, branchId, [item.get(code)!])).get(item.get(code)!) ?? 0;

async function productByRef(ref: string) {
  const [p] = await db.select().from(products).where(eq(products.sourceRef, ref));
  const sizes = await db.select().from(productSizes).where(eq(productSizes.productId, p.id)).orderBy(productSizes.sort);
  const groups = await db.select().from(optionGroups).where(eq(optionGroups.productId, p.id));
  const opts = groups.length ? await db.select().from(options).where(inArray(options.groupId, groups.map((g) => g.id))) : [];
  return { ...p, sizes, groups, opts };
}

/** A line with the defaults for required groups, plus extra option refs. */
function lineFor(p: Awaited<ReturnType<typeof productByRef>>, opts: { size?: number; extraRefs?: string[]; qty?: number } = {}) {
  const optionIds: number[] = [];
  for (const g of p.groups) {
    const extra = p.opts.filter((o) => o.groupId === g.id && opts.extraRefs?.includes(o.sourceRef ?? ""));
    if (extra.length) optionIds.push(...extra.map((o) => o.id));
    else if (g.required) optionIds.push((p.opts.find((o) => o.groupId === g.id && o.isDefault) ?? p.opts.find((o) => o.groupId === g.id)!).id);
  }
  return { productId: p.id, sizeId: p.sizes.length ? p.sizes[opts.size ?? 0].id : null, optionIds, qty: opts.qty ?? 1 };
}

beforeAll(async () => {
  const bs = await db.select().from(branches);
  midtown = bs.find((b) => b.slug === "midtown")!.id;
  hilltop = bs.find((b) => b.slug === "hilltop")!.id;
  bakery = bs.find((b) => b.slug === "bakery")!.id;
  const people = await db.select().from(staff);
  const actor = (role: string, branchId: number | null): Actor => ({ staffId: people.find((p) => p.role === role)!.id, role: people.find((p) => p.role === role)!.role, branchId });
  owner = actor("owner", null);
  manager = actor("manager", midtown);
  cashier = actor("cashier", midtown);
  waiter = { ...actor("waiter", midtown), role: "stock" };
  kitchen = actor("kitchen", bakery);
  for (const r of await db.select({ id: stockItems.id, code: stockItems.code }).from(stockItems)) item.set(r.code!, r.id);
  unsubscribe = subscribe((e) => events.push(e));
});

afterAll(() => unsubscribe?.());

describe("sites", () => {
  it("keeps the central bakery out of customer, POS and waiter branch lists", async () => {
    const stores = await listBranches();
    expect(stores.some((b) => b.slug === "bakery")).toBe(false);
    expect((await listBranches({ includeKitchen: true })).some((b) => b.slug === "bakery")).toBe(true);
    expect(await code(getStoreBranch("bakery"))).toBe("branch_not_found");
    expect(await code(getStoreBranch(bakery))).toBe("branch_not_found");
    // the bakery's people enter at the bakery only, whatever extra portals nobody gave them
    expect(portalsOf("kitchen", [])).toEqual(["bakery"]);
    expect(portalsOf("waiter", ["stock", "admin", "manager"])).toEqual(["waiter", "stock"]);
    expect(portalsOf("manager", [])).toEqual(["manager"]);
    expect(portalsOf("owner", ["pos"])).toEqual(["admin"]);
    expect(portalRole("stock", "manager")).toBe("stock"); // whoever counts, counts blind
  });
});

describe("recipes and costing", () => {
  it("costs a product per size with margin and food cost on the price without tax", async () => {
    const latte = await productByRef("p-10336"); // Hot Almond Latte
    const rows = await listRecipeProducts();
    const row = rows.find((r) => r.id === latte.id)!;
    expect(row.hasRecipe).toBe(true);
    const small = row.sizes[0];
    // 18 g beans (18 JOD/kg) + 200 ml milk (0.95/L) + 20 ml almond syrup (3/L) + 12oz cup + lid + sleeve
    expect(small.cost).toBeCloseTo(324 + 190 + 60 + 60 + 25 + 15, 3);
    expect(small.foodCostPct).toBeCloseTo((small.cost / ((small.price * 100) / 108)) * 100, 6);
    expect(small.marginPct + small.foodCostPct).toBeCloseTo(100, 6);
    const recipe = await getRecipe(latte.id);
    expect(recipe.lines.some((l) => l.sizeId === null)).toBe(true); // beans: all sizes
    expect(recipe.effects.some((e) => e.kind === "replace")).toBe(true); // milk alternatives
  });

  it("every product has a recipe except the deliberate exceptions", async () => {
    const rows = await listRecipeProducts();
    const without = rows.filter((r) => !r.hasRecipe);
    expect(rows).toHaveLength(309);
    expect(without.length).toBe(31);
  });
});

describe("prep production", () => {
  it("moves the inputs out and the output in, at the recipe's cost", async () => {
    const before = { sugar: await qtyAt(bakery, "sugar"), extract: await qtyAt(bakery, "almond_extract"), syrup: await qtyAt(bakery, "syrup_almond") };
    const run = await produce(kitchen, { branchId: bakery, itemId: item.get("syrup_almond")!, qty: 2000 });
    expect(run.costMf).toBe(3000);
    expect(await qtyAt(bakery, "sugar")).toBeCloseTo(before.sugar - 1200, 4);
    expect(await qtyAt(bakery, "almond_extract")).toBeCloseTo(before.extract - 120, 4);
    expect(await qtyAt(bakery, "syrup_almond")).toBeCloseTo(before.syrup + 2000, 4);
    const moves = await db.select().from(stockMovements).where(and(eq(stockMovements.refType, "production"), eq(stockMovements.refId, String(run.id))));
    expect(moves.map((m) => m.type).sort()).toEqual(["production_in", "production_out", "production_out"]);
    expect(await code(produce(cashier, { branchId: midtown, itemId: item.get("syrup_almond")!, qty: 1 }))).toBe("role_not_allowed");
  });
});

describe("sale deduction", () => {
  it("deducts recipe + option effects when a POS order is created, once, and reverses on void", async () => {
    const icedLatte = await productByRef("p-10352"); // sizes small/medium, milk type group mg_25
    const oat0 = await qtyAt(midtown, "milk_oat");
    const milk0 = await qtyAt(midtown, "milk_full");
    const beans0 = await qtyAt(midtown, "beans_espresso");
    const order = await createPosOrder(cashier, { type: "takeaway", items: [lineFor(icedLatte, { size: 1, extraRefs: ["opt_25_65", "opt_45_221"], qty: 2 })] });
    // Medium iced latte: 220 ml milk -> oat milk; 18 g + 9 g extra shot; x2
    expect(await qtyAt(midtown, "milk_oat")).toBeCloseTo(oat0 - 440, 4);
    expect(await qtyAt(midtown, "milk_full")).toBeCloseTo(milk0, 4);
    expect(await qtyAt(midtown, "beans_espresso")).toBeCloseTo(beans0 - 54, 4);
    const [itemRow] = await db.execute<{ id: number }>(sql`select id from order_items where order_id = ${order.id}`).then((r) => r.rows);
    const moves = await db.select().from(stockMovements).where(eq(stockMovements.orderItemId, itemRow.id));
    expect(moves.every((m) => m.type === "sale" && m.qty < 0)).toBe(true);

    // Idempotent: deducting the same item again does nothing.
    const again = await db.transaction((tx) => deductSaleItems(tx, { branchId: midtown, orderItemIds: [itemRow.id] }));
    expect(again).toBeNull();
    expect(await qtyAt(midtown, "milk_oat")).toBeCloseTo(oat0 - 440, 4);

    // Void puts it back.
    await voidItem(manager, order.id, itemRow.id, "mistake");
    expect(await qtyAt(midtown, "milk_oat")).toBeCloseTo(oat0, 4);
    expect(await qtyAt(midtown, "beans_espresso")).toBeCloseTo(beans0, 4);
    const [mark] = await db.select().from(saleDeductions).where(eq(saleDeductions.orderItemId, itemRow.id));
    expect(mark.reversedAt).not.toBeNull();
    const reversal = await db.select().from(stockMovements).where(and(eq(stockMovements.orderItemId, itemRow.id), eq(stockMovements.type, "sale_reversal")));
    expect(reversal.reduce((s, m) => s + m.qty, 0)).toBeCloseTo(-moves.reduce((s, m) => s + m.qty, 0), 4);
  });

  it("a voided item that was already made is waste, not back on the shelf; cancelling does the same", async () => {
    const icedLatte = await productByRef("p-10352");
    const oat0 = await qtyAt(midtown, "milk_oat");
    const order = await createPosOrder(cashier, { type: "takeaway", items: [lineFor(icedLatte, { size: 1, extraRefs: ["opt_25_65"], qty: 1 }), lineFor(icedLatte, { size: 1, extraRefs: ["opt_25_65"], qty: 1 })] });
    const rows = (await db.execute<{ id: number }>(sql`select id from order_items where order_id = ${order.id} order by id`)).rows;
    expect(await qtyAt(midtown, "milk_oat")).toBeCloseTo(oat0 - 440, 4);
    await setStatus(manager, order.id, "ready"); // the barista made them
    await voidItem(manager, order.id, rows[0].id, "guest left");
    expect(await qtyAt(midtown, "milk_oat")).toBeCloseTo(oat0 - 440, 4); // not put back
    const wasted = await db.select().from(stockMovements).where(eq(stockMovements.orderItemId, rows[0].id));
    expect(wasted.length).toBeGreaterThan(0);
    expect(wasted.every((m) => m.type === "waste" && m.reason === "voided")).toBe(true);
    await setStatus(manager, order.id, "cancelled");
    expect(await qtyAt(midtown, "milk_oat")).toBeCloseTo(oat0 - 440, 4);
    const second = await db.select().from(stockMovements).where(eq(stockMovements.orderItemId, rows[1].id));
    expect(second.every((m) => m.type === "waste" && m.reason === "voided")).toBe(true);
  });

  it("takes from the batch that expires first (FIFO by expiry) at the default location", async () => {
    const milkFridge = (await db.select().from(storageLocations).where(and(eq(storageLocations.branchId, hilltop), eq(storageLocations.nameEn, "Milk fridge"))))[0];
    const id = item.get("milk_lactose")!;
    await db.delete(stockBatches).where(and(eq(stockBatches.itemId, id), eq(stockBatches.branchId, hilltop)));
    const [late] = await db.insert(stockBatches).values({ itemId: id, branchId: hilltop, locationId: milkFridge.id, qty: 1000, expiresOn: "2030-01-10", source: "test" }).returning();
    const [early] = await db.insert(stockBatches).values({ itemId: id, branchId: hilltop, locationId: milkFridge.id, qty: 1000, expiresOn: "2030-01-05", source: "test" }).returning();
    const latte = await productByRef("p-10338"); // Hot Latte
    await createPosOrder({ ...manager, branchId: hilltop }, { type: "takeaway", items: [lineFor(latte, { size: 0, extraRefs: ["opt_25_68"] })] });
    const [e] = await db.select().from(stockBatches).where(eq(stockBatches.id, early.id));
    const [l] = await db.select().from(stockBatches).where(eq(stockBatches.id, late.id));
    expect(e.qty).toBe(800);
    expect(l.qty).toBe(1000);
  });

  it("never blocks a sale: stock goes negative and the badge source reports it", async () => {
    const water = await productByRef("p-10386");
    const id = item.get("water_500")!;
    await db.delete(stockBatches).where(and(eq(stockBatches.itemId, id), eq(stockBatches.branchId, hilltop)));
    await createPosOrder({ ...manager, branchId: hilltop }, { type: "takeaway", items: [lineFor(water, { qty: 3 })] });
    expect(await qtyAt(hilltop, "water_500")).toBe(-3);
    const { negativeStockProducts } = await import("@/server/stock");
    expect((await negativeStockProducts(hilltop)).some((p) => p.productId === water.id)).toBe(true);
    await receiveStock({ ...manager, branchId: hilltop }, { branchId: hilltop, lines: [{ itemId: id, qty: 1, unitPrice: 4800 }] });
    expect(await qtyAt(hilltop, "water_500")).toBe(21); // 24 in, deficit of 3 filled first
    const negatives = await db.select().from(stockBatches).where(and(eq(stockBatches.itemId, id), eq(stockBatches.branchId, hilltop), sql`${stockBatches.qty} < 0`));
    expect(negatives).toHaveLength(0);
  });

  it("reconciles items whose deduction is missing", async () => {
    const espresso = await productByRef("p-10342");
    const order = await createPosOrder(cashier, { type: "takeaway", items: [lineFor(espresso)] });
    const [row] = await db.execute<{ id: number }>(sql`select id from order_items where order_id = ${order.id}`).then((r) => r.rows);
    const beans = await qtyAt(midtown, "beans_espresso");
    // Simulate a failed savepoint: no marker, no movements.
    await db.delete(stockMovements).where(eq(stockMovements.orderItemId, row.id));
    await db.delete(saleDeductions).where(eq(saleDeductions.orderItemId, row.id));
    await db.update(stockBatches).set({ qty: sql`${stockBatches.qty} + 18` }).where(sql`id = (select id from stock_batches where item_id = ${item.get("beans_espresso")!} and branch_id = ${midtown} and qty > 0 order by id limit 1)`);
    expect(await reconcileSaleDeductions({ branchId: midtown })).toBeGreaterThanOrEqual(1);
    expect(await qtyAt(midtown, "beans_espresso")).toBeCloseTo(beans, 4);
  });
});

describe("auto-hide", () => {
  it("hides a product when a tracked ingredient runs out and brings it back on receive, live", async () => {
    const water = await productByRef("p-10386"); // Water 500 ml -> water_500
    const id = item.get("water_500")!;
    const have = await qtyAt(midtown, "water_500");
    expect(have).toBeGreaterThan(0);
    events.length = 0;
    await recordWaste(manager, { branchId: midtown, itemId: id, qty: have, reason: "damaged" });
    const hidden = await db.select().from(productStockOut).where(and(eq(productStockOut.productId, water.id), eq(productStockOut.branchId, midtown)));
    expect(hidden).toHaveLength(1);
    expect(hidden[0].itemIds).toEqual([id]);
    let menu = await getMenu({ branchId: midtown });
    expect(menu.categories.flatMap((c) => c.products).some((p) => p.id === water.id)).toBe(false);
    const pos = await getMenu({ branchId: midtown, includeUnavailable: true });
    expect(pos.categories.flatMap((c) => c.products).find((p) => p.id === water.id)).toMatchObject({ available: false, stockOut: true });
    expect(events.some((e) => e.type === "menu.updated" && e.branchId === midtown)).toBe(true);
    expect(events.find((e) => e.type === "stock.availability")).toMatchObject({ branchId: midtown, hidden: [water.id] });
    // Still on sale at other branches.
    menu = await getMenu({ branchId: hilltop });
    expect(menu.categories.flatMap((c) => c.products).some((p) => p.id === water.id)).toBe(true);

    events.length = 0;
    await receiveStock(manager, { branchId: midtown, invoiceNo: "T-1", lines: [{ itemId: id, qty: 2, unitPrice: 4800 }] });
    menu = await getMenu({ branchId: midtown });
    expect(menu.categories.flatMap((c) => c.products).some((p) => p.id === water.id)).toBe(true);
    expect(events.find((e) => e.type === "stock.availability")).toMatchObject({ branchId: midtown, shown: [water.id] });
  });

  it("starts with the seeded out-of-stock products hidden at midtown", async () => {
    const latte = await productByRef("p-10336");
    const menu = await getMenu({ branchId: midtown });
    expect(menu.categories.flatMap((c) => c.products).some((p) => p.id === latte.id)).toBe(false);
    const alerts = await stockAlerts(midtown);
    expect(alerts.hiddenProducts.some((h) => h.productId === latte.id)).toBe(true);
    expect(alerts.out.some((o) => o.itemId === item.get("syrup_almond"))).toBe(true);
  });
});

describe("transfers", () => {
  it("bakery dispatch: sent (in transit) -> received with a shortage", async () => {
    const bakery0 = await qtyAt(bakery, "croissant_dough");
    const hilltop0 = await qtyAt(hilltop, "croissant_dough");
    const t = await createTransfer(kitchen, { fromBranchId: bakery, toBranchId: hilltop, lines: [{ itemId: item.get("croissant_dough")!, qty: 30 }] });
    expect(t.status).toBe("sent");
    expect(await qtyAt(bakery, "croissant_dough")).toBeCloseTo(bakery0 - 30, 4);
    expect(await qtyAt(hilltop, "croissant_dough")).toBeCloseTo(hilltop0, 4);
    const plan = await dispatchPlan(bakery);
    expect(plan.stores.length).toBeGreaterThan(0);

    const hilltopManager = { ...manager, branchId: hilltop };
    expect(await code(receiveTransfer(manager, t.id))).toBe("wrong_branch");
    const lines = (await db.execute<{ id: number }>(sql`select id from stock_transfer_lines where transfer_id = ${t.id}`)).rows;
    const done = await receiveTransfer(hilltopManager, t.id, { lines: [{ lineId: lines[0].id, qtyReceived: 27 }] });
    expect(done.status).toBe("received");
    expect(await qtyAt(hilltop, "croissant_dough")).toBeCloseTo(hilltop0 + 27, 4);
    const [line] = (await db.execute<{ qty_sent: string; qty_received: string }>(sql`select qty_sent, qty_received from stock_transfer_lines where id = ${lines[0].id}`)).rows;
    expect(Number(line.qty_sent) - Number(line.qty_received)).toBe(3);
    expect(await code(receiveTransfer(hilltopManager, t.id))).toBe("transfer_not_pending");
  });
});

describe("counts", () => {
  it("staff submit a blind count; a manager approves it into count_adjust movements", async () => {
    const dry = (await db.select().from(storageLocations).where(and(eq(storageLocations.branchId, midtown), eq(storageLocations.nameEn, "Dry store"))))[0];
    const sheet = await countSheet(midtown, dry.id);
    const sugar = sheet.find((s) => s.itemId === item.get("frappe_base"))!;
    expect(sugar.expected).toBeGreaterThan(500);
    const count = await submitCount(waiter, { branchId: midtown, locationId: dry.id, blind: true, lines: [{ itemId: sugar.itemId, counted: sugar.expected - 500 }] });
    expect(count.status).toBe("submitted");
    expect(count.varianceFils).toBe(Math.round((-500 * sugar.costMf) / 1000));
    expect(await code(approveCount(waiter, count.id))).toBe("role_not_allowed");
    expect(await code(approveCount(owner, count.id))).toBe("role_not_allowed"); // the owner only follows counts
    const before = await qtyAt(midtown, "frappe_base");
    await approveCount(manager, count.id);
    expect(await qtyAt(midtown, "frappe_base")).toBeCloseTo(before - 500, 4);
    const adj = await db.select().from(stockMovements).where(and(eq(stockMovements.refType, "count"), eq(stockMovements.refId, String(count.id))));
    expect(adj.every((m) => m.type === "count_adjust")).toBe(true);
    expect(adj.reduce((s, m) => s + m.qty, 0)).toBeCloseTo(-500, 4);
    expect(await code(approveCount(manager, count.id))).toBe("count_not_pending");

    const other = await submitCount(waiter, { branchId: midtown, locationId: dry.id, lines: [{ itemId: sugar.itemId, counted: 1 }] });
    expect(await code(rejectCount(owner, other.id))).toBe("role_not_allowed");
    const rejected = await rejectCount(manager, other.id, "recount");
    expect(rejected.status).toBe("rejected");
  });
});

describe("temperatures", () => {
  it("an out-of-range reading opens an alert (with an event) until a manager resolves it with a note", async () => {
    const display = (await db.select().from(storageLocations).where(and(eq(storageLocations.branchId, midtown), eq(storageLocations.nameEn, "Display fridge"))))[0];
    events.length = 0;
    const ok = await logTemperature(waiter, { locationId: display.id, temp: 3.5 });
    expect(ok.outOfRange).toBe(false);
    // every reading goes out live, in range too
    expect(events.find((e) => e.type === "stock.temp")).toMatchObject({ branchId: midtown, locationId: display.id, temp: 3.5, outOfRange: false });
    expect(events.some((e) => e.type === "stock.alert")).toBe(false);
    const bad = await logTemperature(waiter, { locationId: display.id, temp: 8.2 });
    expect(bad.outOfRange).toBe(true);
    expect(bad.alertId).not.toBeNull();
    expect(events.find((e) => e.type === "stock.alert")).toMatchObject({ branchId: midtown, status: "open", temp: 8.2 });
    const again = await logTemperature(waiter, { locationId: display.id, temp: 9 });
    expect(again.alertId).toBe(bad.alertId); // one open alert per location
    const cards = await fridgesView(midtown);
    expect(cards.find((c) => c.id === display.id)?.state).toBe("alert");

    expect(await code(resolveTempAlert(waiter, bad.alertId!, "fixed"))).toBe("role_not_allowed");
    expect(await code(resolveTempAlert(owner, bad.alertId!, "fixed"))).toBe("owner_monitor_only");
    expect(await code(resolveTempAlert(manager, bad.alertId!, "  "))).toBe("note_required");
    const done = await resolveTempAlert(manager, bad.alertId!, "الباب كان مفتوح");
    expect(done.status).toBe("resolved");
    const [row] = await db.select().from(tempAlerts).where(eq(tempAlerts.id, bad.alertId!));
    expect(row.note).toBe("الباب كان مفتوح");
    const dry = (await db.select().from(storageLocations).where(and(eq(storageLocations.branchId, midtown), eq(storageLocations.type, "dry"))))[0];
    expect(await code(logTemperature(waiter, { locationId: dry.id, temp: 20 }))).toBe("not_cold_location");  });

  it("baristas log the branch's readings; the owner only follows them; a cashier can't", async () => {
    const milk = (await db.select().from(storageLocations).where(and(eq(storageLocations.branchId, midtown), eq(storageLocations.type, "fridge"))))[0];
    const barista: Actor = { ...cashier, role: "barista" };
    const ok = await logTemperature(barista, { locationId: milk.id, temp: 3.1 });
    expect(ok.outOfRange).toBe(false);
    expect(ok.log.staffId).toBe(barista.staffId);
    expect(await code(logTemperature(owner, { locationId: milk.id, temp: 3 }))).toBe("owner_monitor_only");
    expect(await code(logTemperature(cashier, { locationId: milk.id, temp: 3 }))).toBe("role_not_allowed");
    expect(await code(logTemperature({ ...barista, branchId: hilltop }, { locationId: milk.id, temp: 3 }))).not.toBeNull();
  });
});

describe("reports", () => {
  it("lists items with par, days of cover and grouped movements", async () => {
    const rows = await inventoryItems(midtown);
    const milk = rows.find((r) => r.itemId === item.get("milk_full"))!;
    expect(milk.par).toBe(30000);
    expect(milk.avgDaily).toBeGreaterThan(0);
    expect(milk.daysCover).not.toBeNull();
    const all = await inventoryItems(null);
    expect(all.find((r) => r.itemId === item.get("milk_full"))!.par).toBeGreaterThan(milk.par);
    const moves = await listMovements({ branchId: midtown, limit: 10 });
    expect(moves.length).toBeGreaterThan(0);
    const sale = (await listMovements({ branchId: midtown, type: "sale", limit: 50 })).find((m) => m.titleEn);
    expect(sale?.lines.length).toBeGreaterThan(1);
    expect(owner.branchId).toBeNull();
  });
});
