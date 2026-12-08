/**
 * Inventory gaps: storage-location admin, default consumption locations, sending transfers from
 * /stock (source location, FIFO), production with and without a recipe, and the reconcile job.
 * Runs against cafeflow_test (seeded once per `npm test`).
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import { branches, optionGroups, options, prepRecipes, products, productSizes, saleDeductions, staff, stockBatches, stockItems, stockItemSites, stockMovements, storageLocations } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { AppError } from "@/server/errors";
import { createPosOrder } from "@/server/orders";
import { onHandAt } from "@/server/stock";
import { itemDefaults, locationsAdmin, reorderLocations, saveLocation } from "@/server/stock-admin";
import { runReconcileOnce } from "@/server/stock-jobs";
import { createTransfer, NO_RECIPE_NOTE, produce, receiveTransfer, setItemDefaultLocation } from "@/server/stock-ops";
import { dispatchPlan, listTransfers, missingProductionRecipes } from "@/server/stock-reports";

let midtown: number;
let hilltop: number;
let bakery: number;
let owner: Actor;
let manager: Actor;
let hilltopManager: Actor;
let cashier: Actor;
let waiter: Actor;
let kitchen: Actor;
const item = new Map<string, number>();

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof AppError) return err.code;
    throw err;
  }
  throw new Error("expected an AppError");
}

const qtyAt = async (branchId: number, c: string) => (await onHandAt(db, branchId, [item.get(c)!])).get(item.get(c)!) ?? 0;
const locNamed = async (branchId: number, nameEn: string) => (await db.select().from(storageLocations).where(and(eq(storageLocations.branchId, branchId), eq(storageLocations.nameEn, nameEn))))[0];

async function productLine(ref: string, sizeIndex = 0) {
  const [p] = await db.select().from(products).where(eq(products.sourceRef, ref));
  const sizes = await db.select().from(productSizes).where(eq(productSizes.productId, p.id)).orderBy(productSizes.sort);
  const groups = await db.select().from(optionGroups).where(eq(optionGroups.productId, p.id));
  const opts = groups.length ? await db.select().from(options).where(inArray(options.groupId, groups.map((g) => g.id))) : [];
  const optionIds = groups.filter((g) => g.required).map((g) => (opts.find((o) => o.groupId === g.id && o.isDefault) ?? opts.find((o) => o.groupId === g.id)!).id);
  return { productId: p.id, sizeId: sizes.length ? sizes[sizeIndex].id : null, optionIds, qty: 1 };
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
  hilltopManager = actor("manager", hilltop);
  cashier = actor("cashier", midtown);
  waiter = actor("waiter", midtown);
  kitchen = actor("kitchen", bakery);
  for (const r of await db.select({ id: stockItems.id, code: stockItems.code }).from(stockItems)) item.set(r.code!, r.id);
});

describe("storage locations", () => {
  it("adds, edits, reorders and deactivates locations per site, with the range rules", async () => {
    const fridge = await saveLocation(hilltopManager, null, { branchId: hilltop, nameAr: "ثلاجة المشروبات", nameEn: "Drinks fridge", type: "fridge", tempMin: 2, tempMax: 6 });
    expect(fridge.active).toBe(true);
    const all = await locationsAdmin(hilltop);
    expect(all.at(-1)!.id).toBe(fridge.id); // new locations go last
    expect(all.find((l) => l.id === fridge.id)).toMatchObject({ items: 0, batches: 0, defaults: 0 });

    // Edit: rename and change the range. A dry store never keeps a range.
    const edited = await saveLocation(hilltopManager, fridge.id, { branchId: hilltop, nameAr: "ثلاجة العصير", nameEn: "Juice fridge", type: "fridge", tempMin: 1, tempMax: 4 });
    expect(edited).toMatchObject({ nameEn: "Juice fridge", tempMin: 1, tempMax: 4 });
    const dry = await saveLocation(owner, null, { branchId: bakery, nameAr: "مخزن التغليف", nameEn: "Packaging store", type: "dry", tempMin: 3, tempMax: 9 });
    expect(dry).toMatchObject({ tempMin: null, tempMax: null, branchId: bakery });

    // Rules.
    expect(await code(saveLocation(hilltopManager, null, { branchId: hilltop, nameAr: "س", nameEn: "x", type: "freezer", tempMin: null, tempMax: -16 }))).toBe("range_required");
    expect(await code(saveLocation(hilltopManager, null, { branchId: hilltop, nameAr: "س", nameEn: "x", type: "fridge", tempMin: 6, tempMax: 2 }))).toBe("invalid_range");
    expect(await code(saveLocation(manager, fridge.id, { branchId: hilltop, nameAr: "س", nameEn: "x", type: "fridge", tempMin: 1, tempMax: 4 }))).toBe("wrong_branch");
    expect(await code(saveLocation(waiter, null, { branchId: midtown, nameAr: "س", nameEn: "x", type: "dry", tempMin: null, tempMax: null }))).toBe("role_not_allowed");
    expect(await code(saveLocation(owner, fridge.id, { branchId: midtown, nameAr: "س", nameEn: "x", type: "fridge", tempMin: 1, tempMax: 4 }))).toBe("invalid_location");

    // Reorder: move the new fridge to the top.
    const ordered = await reorderLocations(hilltopManager, { branchId: hilltop, ids: [fridge.id] });
    expect(ordered[0].id).toBe(fridge.id);
    expect(ordered.map((l) => l.sort)).toEqual(ordered.map((_, i) => i));
    expect(await code(reorderLocations(hilltopManager, { branchId: hilltop, ids: [dry.id] }))).toBe("invalid_location");

    // Deactivate an empty location: fine.
    const off = await saveLocation(hilltopManager, fridge.id, { ...edited, active: false });
    expect(off.active).toBe(false);
  });

  it("refuses to deactivate a location that still holds stock, and clears it as a default once empty", async () => {
    const loc = await saveLocation(manager, null, { branchId: midtown, nameAr: "ثلاجة مؤقتة", nameEn: "Temp fridge", type: "fridge", tempMin: 1, tempMax: 5 });
    const id = item.get("milk_skim")!;
    await setItemDefaultLocation(manager, { itemId: id, branchId: midtown, locationId: loc.id });
    const [batch] = await db.insert(stockBatches).values({ itemId: id, branchId: midtown, locationId: loc.id, qty: 500, source: "test" }).returning();
    expect((await locationsAdmin(midtown)).find((l) => l.id === loc.id)).toMatchObject({ items: 1, batches: 1, defaults: 1 });

    const body = { branchId: midtown, nameAr: loc.nameAr, nameEn: loc.nameEn, type: "fridge" as const, tempMin: 1, tempMax: 5, active: false };
    const err = await saveLocation(manager, loc.id, body).catch((e: AppError) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe("location_has_stock");
    expect((err as AppError).status).toBe(409);
    expect((err as AppError).details).toMatchObject({ items: 1 });
    const [still] = await db.select().from(storageLocations).where(eq(storageLocations.id, loc.id));
    expect(still.active).toBe(true);

    // Move the stock out, then it can be turned off; the item's default is cleared.
    await db.update(stockBatches).set({ locationId: (await locNamed(midtown, "Milk fridge")).id }).where(eq(stockBatches.id, batch.id));
    const off = await saveLocation(manager, loc.id, body);
    expect(off.active).toBe(false);
    const [site] = await db.select().from(stockItemSites).where(and(eq(stockItemSites.itemId, id), eq(stockItemSites.branchId, midtown)));
    expect(site.defaultLocationId).toBeNull();
    expect(await code(setItemDefaultLocation(manager, { itemId: id, branchId: midtown, locationId: loc.id }))).toBe("invalid_location");
  });
});

describe("default consumption location", () => {
  it("a sale takes from the item's default location first, even when another location's batch expires sooner", async () => {
    const id = item.get("milk_full")!;
    const shelf = await saveLocation(hilltopManager, null, { branchId: hilltop, nameAr: "ثلاجة الحليب 2", nameEn: "Milk fridge 2", type: "fridge", tempMin: 1, tempMax: 4 });
    const milkFridge = await locNamed(hilltop, "Milk fridge");
    await db.delete(stockBatches).where(and(eq(stockBatches.itemId, id), eq(stockBatches.branchId, hilltop)));
    const [soon] = await db.insert(stockBatches).values({ itemId: id, branchId: hilltop, locationId: milkFridge.id, qty: 5000, expiresOn: "2030-01-01", source: "test" }).returning();
    const [later] = await db.insert(stockBatches).values({ itemId: id, branchId: hilltop, locationId: shelf.id, qty: 5000, expiresOn: "2030-03-01", source: "test" }).returning();

    await setItemDefaultLocation(hilltopManager, { itemId: id, branchId: hilltop, locationId: shelf.id });
    expect((await itemDefaults(hilltop)).find((r) => r.itemId === id)?.defaultLocationId).toBe(shelf.id);
    const latte = await productLine("p-10338"); // Hot Latte, full milk by default
    await createPosOrder({ ...cashier, branchId: hilltop }, { type: "takeaway", items: [latte] });
    const [s1] = await db.select().from(stockBatches).where(eq(stockBatches.id, soon.id));
    const [l1] = await db.select().from(stockBatches).where(eq(stockBatches.id, later.id));
    expect(s1.qty).toBe(5000);
    expect(l1.qty).toBeLessThan(5000);
    const used = 5000 - l1.qty;
    const moves = await db.select().from(stockMovements).where(and(eq(stockMovements.itemId, id), eq(stockMovements.branchId, hilltop), eq(stockMovements.type, "sale"))).orderBy(sql`${stockMovements.id} desc`).limit(1);
    expect(moves[0].locationId).toBe(shelf.id);

    // Back to no default: FIFO by expiry across the site (the milk fridge batch goes first).
    await setItemDefaultLocation(hilltopManager, { itemId: id, branchId: hilltop, locationId: null });
    await createPosOrder({ ...cashier, branchId: hilltop }, { type: "takeaway", items: [latte] });
    const [s2] = await db.select().from(stockBatches).where(eq(stockBatches.id, soon.id));
    expect(s2.qty).toBeCloseTo(5000 - used, 4);
  });
});

describe("sending transfers from /stock", () => {
  it("a branch manager sends from a chosen location (FIFO there, rest from the site), the other branch receives it", async () => {
    const id = item.get("beans_espresso")!;
    const bar = await locNamed(midtown, "Bar");
    const atBar = Number((await db.execute<{ q: number }>(sql`select coalesce(sum(qty), 0)::float8 q from stock_batches where item_id = ${id} and branch_id = ${midtown} and location_id = ${bar.id} and qty > 0`)).rows[0].q);
    expect(atBar).toBeGreaterThan(0);
    const c8 = await qtyAt(midtown, "beans_espresso");
    const rb = await qtyAt(hilltop, "beans_espresso");
    const want = atBar + 500; // more than the bar holds: the rest comes from the dry store

    expect(await code(createTransfer(waiter, { fromBranchId: midtown, toBranchId: hilltop, lines: [{ itemId: id, qty: 100 }] }))).toBe("role_not_allowed");
    expect(await code(createTransfer(manager, { fromBranchId: midtown, toBranchId: hilltop, lines: [{ itemId: id, qty: 100, locationId: (await locNamed(hilltop, "Bar")).id }] }))).toBe("invalid_location");

    const t = await createTransfer(manager, { fromBranchId: midtown, toBranchId: hilltop, note: "من /stock", lines: [{ itemId: id, qty: want, locationId: bar.id }] });
    expect(t.status).toBe("sent");
    expect(await qtyAt(midtown, "beans_espresso")).toBeCloseTo(c8 - want, 4);
    const out = await db.select().from(stockMovements).where(and(eq(stockMovements.refType, "transfer"), eq(stockMovements.refId, String(t.id)), eq(stockMovements.type, "transfer_out")));
    expect(out.filter((m) => m.locationId === bar.id).reduce((s, m) => s + m.qty, 0)).toBeCloseTo(-atBar, 4);
    expect(out.reduce((s, m) => s + m.qty, 0)).toBeCloseTo(-want, 4);
    expect(out.some((m) => m.locationId !== bar.id)).toBe(true);

    // Incoming at the destination (the /stock receive tab) and listed for admin (all sites).
    expect((await listTransfers({ branchId: hilltop, status: "sent", direction: "in" })).some((x) => x.id === t.id)).toBe(true);
    expect((await listTransfers({ branchId: null, status: "sent" })).some((x) => x.id === t.id)).toBe(true);

    await receiveTransfer(hilltopManager, t.id);
    expect(await qtyAt(hilltop, "beans_espresso")).toBeCloseTo(rb + want, 4);
    expect((await listTransfers({ branchId: hilltop, status: "sent", direction: "in" })).some((x) => x.id === t.id)).toBe(false);
  });

  it("kitchen staff send the bakery's dispatch plan to a branch", async () => {
    const plan = await dispatchPlan(bakery);
    const store = plan.stores.find((s) => s.branchId === hilltop && s.lines.length) ?? plan.stores.find((s) => s.lines.length)!;
    const lines = store.lines.slice(0, 3).map((l) => ({ itemId: l.itemId, qty: l.need }));
    const before = await onHandAt(db, store.branchId, lines.map((l) => l.itemId));
    const t = await createTransfer(kitchen, { fromBranchId: bakery, toBranchId: store.branchId, note: "دفعة اليوم", lines });
    const after = await dispatchPlan(bakery);
    for (const l of lines) {
      const now = after.stores.find((s) => s.branchId === store.branchId)!.lines.find((x) => x.itemId === l.itemId);
      expect(now?.need ?? 0).toBeLessThan(l.qty + 0.001); // in transit counts against the need
    }
    expect(await code(createTransfer(kitchen, { fromBranchId: midtown, toBranchId: hilltop, lines }))).toBe("wrong_branch");
    const receiver = store.branchId === midtown ? manager : { ...manager, branchId: store.branchId };
    await receiveTransfer(receiver, t.id);
    const got = await onHandAt(db, store.branchId, lines.map((l) => l.itemId));
    for (const l of lines) expect(got.get(l.itemId)!).toBeCloseTo((before.get(l.itemId) ?? 0) + l.qty, 4);
  });
});

describe("bakery production", () => {
  it("seeds a production recipe for every bakery finished good except the deliberate ones", async () => {
    const missing = await missingProductionRecipes(bakery);
    expect(missing.map((m) => m.nameEn).sort()).toEqual(["Cake Pop", "Pack Of Dates"]);
    const withRecipe = await db.execute<{ n: number }>(sql`
      select count(*)::int n from stock_item_sites s join stock_items i on i.id = s.item_id
      where s.branch_id = ${bakery} and i.category = 'bakery' and exists (select 1 from prep_recipes p where p.output_item_id = i.id)`);
    expect(Number(withRecipe.rows[0].n)).toBeGreaterThanOrEqual(80);
  });

  it("producing a cake with a recipe deducts its ingredients at the recipe's cost", async () => {
    const cake = item.get("cake_carrot")!;
    const [prep] = await db.select().from(prepRecipes).where(eq(prepRecipes.outputItemId, cake));
    expect(prep).toBeDefined();
    const before = { flour: await qtyAt(bakery, "flour"), carrots: await qtyAt(bakery, "carrots"), eggs: await qtyAt(bakery, "eggs"), cheese: await qtyAt(bakery, "cream_cheese"), cake: await qtyAt(bakery, "cake_carrot") };
    const run = await produce(kitchen, { branchId: bakery, itemId: cake, qty: 2 });
    expect(run.prepId).toBe(prep.id);
    expect(await qtyAt(bakery, "cake_carrot")).toBeCloseTo(before.cake + 2, 4);
    expect(await qtyAt(bakery, "flour")).toBeCloseTo(before.flour - 600, 4);
    expect(await qtyAt(bakery, "carrots")).toBeCloseTo(before.carrots - 800, 4);
    expect(await qtyAt(bakery, "eggs")).toBeCloseTo(before.eggs - 8, 4);
    expect(await qtyAt(bakery, "cream_cheese")).toBeCloseTo(before.cheese - 800, 4);
    const moves = await db.select().from(stockMovements).where(and(eq(stockMovements.refType, "production"), eq(stockMovements.refId, String(run.id))));
    expect(moves.filter((m) => m.type === "production_out").length).toBeGreaterThanOrEqual(8);
    expect(moves.find((m) => m.type === "production_in")?.note).toBeNull();
    expect(run.costMf).toBeGreaterThan(3_000_000); // a whole carrot cake costs a few JOD of ingredients
  });

  it("producing an item without a recipe needs the explicit confirmation, recorded on the movement", async () => {
    const pop = item.get("fg_cake_pop")!;
    const flour0 = await qtyAt(bakery, "flour");
    const pop0 = await qtyAt(bakery, "fg_cake_pop");
    const refused = await produce(kitchen, { branchId: bakery, itemId: pop, qty: 10 }).catch((e: AppError) => e);
    expect((refused as AppError).code).toBe("production_no_recipe");
    expect((refused as AppError).status).toBe(422);
    expect(await qtyAt(bakery, "fg_cake_pop")).toBeCloseTo(pop0, 4);

    const run = await produce(kitchen, { branchId: bakery, itemId: pop, qty: 10, withoutRecipe: true, note: "من بقايا الكيك" });
    expect(run.prepId).toBeNull();
    expect(run.note).toBe(`${NO_RECIPE_NOTE} · من بقايا الكيك`);
    expect(await qtyAt(bakery, "fg_cake_pop")).toBeCloseTo(pop0 + 10, 4);
    expect(await qtyAt(bakery, "flour")).toBeCloseTo(flour0, 4);
    const moves = await db.select().from(stockMovements).where(and(eq(stockMovements.refType, "production"), eq(stockMovements.refId, String(run.id))));
    expect(moves.map((m) => m.type)).toEqual(["production_in"]);
    expect(moves[0].note).toContain(NO_RECIPE_NOTE);
    expect((await missingProductionRecipes(bakery)).find((m) => m.itemId === pop)?.freeRuns).toBe(1);
  });
});

describe("reconcile job", () => {
  it("fixes a missing sale deduction, one run at a time", async () => {
    const espresso = await productLine("p-10342");
    const order = await createPosOrder(cashier, { type: "takeaway", items: [espresso] });
    const [row] = (await db.execute<{ id: number }>(sql`select id from order_items where order_id = ${order.id}`)).rows;
    const beans = await qtyAt(midtown, "beans_espresso");
    // Simulate a failed savepoint: no marker, no movements, stock as if never deducted.
    const taken = await db.select().from(stockMovements).where(eq(stockMovements.orderItemId, row.id));
    for (const m of taken) if (m.batchId) await db.update(stockBatches).set({ qty: sql`${stockBatches.qty} - ${m.qty}` }).where(eq(stockBatches.id, m.batchId));
    await db.delete(stockMovements).where(eq(stockMovements.orderItemId, row.id));
    await db.delete(saleDeductions).where(eq(saleDeductions.orderItemId, row.id));
    expect(await qtyAt(midtown, "beans_espresso")).toBeCloseTo(beans + 18, 4);

    const [a, b] = await Promise.all([runReconcileOnce({ branchId: midtown }), runReconcileOnce({ branchId: midtown })]);
    expect([a.skipped, b.skipped].filter(Boolean)).toHaveLength(1);
    const ran = a.skipped ? b : a;
    expect(ran.fixed).toBeGreaterThanOrEqual(1);
    expect(await qtyAt(midtown, "beans_espresso")).toBeCloseTo(beans, 4);
    const [mark] = await db.select().from(saleDeductions).where(eq(saleDeductions.orderItemId, row.id));
    expect(mark).toBeDefined();
    // Nothing left to fix.
    expect((await runReconcileOnce({ branchId: midtown })).fixed).toBe(0);
  });
});
