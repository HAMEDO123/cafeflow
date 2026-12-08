import "server-only";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx } from "@/db";
import {
  branches,
  optionEffects,
  optionGroups,
  options,
  prepRecipeLines,
  prepRecipes,
  products,
  productSizes,
  recipeLines,
  stockBatches,
  stockItems,
  stockItemSites,
  stockReceipts,
  storageLocations,
  supplierItems,
  suppliers,
} from "@/db/schema";
import { assertBranch, assertRole, type Actor } from "./actor";
import { conflict, invalid, notFound } from "./errors";
import { recomputeAvailability } from "./stock";
import { marginFor, prepUnitCostMf, requirementCost, requirementsFor, round4, scaleLines, type EffectLite } from "./stock-math";
import type { StaffRole } from "@/db/schema";
import { INVENTORY_ROLES } from "./stock-ops";
import { getSettings } from "./settings";

/**
 * Inventory master data: stock items, suppliers, locations, product recipes, option effects and
 * prep recipes, plus recipe costing. Admin/manager only.
 */

export const STOCK_CATEGORIES = ["coffee", "dairy", "syrup", "tea", "chocolate", "produce", "cheese", "meat", "bakery", "dry", "drinks", "packaging", "other"] as const;

const id = z.number().int().positive();
const qtyNum = z.number().finite().nonnegative().max(10_000_000);

/** Items, recipes, suppliers, preps and option effects are shared by every branch: the owner's only. */
const MASTER_ROLES: StaffRole[] = ["owner"];

export const stockItemSchema = z.object({
  nameAr: z.string().trim().min(1).max(120),
  nameEn: z.string().trim().min(1).max(120),
  category: z.enum(STOCK_CATEGORIES),
  baseUnit: z.enum(["g", "ml", "pcs"]),
  purchaseUnitAr: z.string().trim().min(1).max(40),
  purchaseUnitEn: z.string().trim().min(1).max(40),
  purchaseFactor: z.number().positive().max(1_000_000),
  /** Cost per base unit, milli-fils. Normally set by receiving; editable for opening values. */
  costMf: z.number().int().nonnegative().max(1_000_000_000),
  shelfLifeDays: z.number().int().positive().max(3650).nullable(),
  isPrepared: z.boolean(),
  track: z.boolean(),
  active: z.boolean(),
});
export type StockItemInput = z.infer<typeof stockItemSchema>;

export async function saveStockItem(actor: Actor, itemId: number | null, input: StockItemInput) {
  assertRole(actor, MASTER_ROLES);
  const values = { ...input, purchaseFactor: round4(input.purchaseFactor) };
  if (itemId === null) {
    const [row] = await db.insert(stockItems).values(values).returning();
    return row;
  }
  const [before] = await db.select().from(stockItems).where(eq(stockItems.id, itemId));
  if (!before) throw notFound("stock_item", { itemId });
  if (before.baseUnit !== values.baseUnit) {
    // 5000 g would become 5000 pieces.
    const used = await db.execute(sql`select 1 from stock_movements where item_id = ${itemId} union all select 1 from stock_batches where item_id = ${itemId} union all select 1 from recipe_lines where item_id = ${itemId} union all select 1 from prep_recipe_lines where item_id = ${itemId} limit 1`);
    if (used.rows.length) throw conflict("unit_locked", "The unit can't change once the item has stock or recipes");
  }
  const [row] = await db.update(stockItems).set(values).where(eq(stockItems.id, itemId)).returning();
  if (before.track !== row.track || before.active !== row.active) await recheckAllStores();
  return row;
}

export async function listStockItems() {
  return db.select().from(stockItems).orderBy(asc(stockItems.category), asc(stockItems.nameAr));
}

// --- suppliers ----------------------------------------------------------------------------------

export const supplierSchema = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(40).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  active: z.boolean().optional(),
  itemIds: z.array(id).max(500).optional(),
});

export async function saveSupplier(actor: Actor, supplierId: number | null, input: z.infer<typeof supplierSchema>) {
  assertRole(actor, MASTER_ROLES);
  return db.transaction(async (tx) => {
    const values = { name: input.name, phone: input.phone || null, notes: input.notes || null, active: input.active ?? true };
    let sid = supplierId;
    if (sid === null) {
      const [row] = await tx.insert(suppliers).values(values).returning({ id: suppliers.id });
      sid = row.id;
    } else {
      const [row] = await tx.update(suppliers).set(values).where(eq(suppliers.id, sid)).returning({ id: suppliers.id });
      if (!row) throw notFound("supplier", { supplierId });
    }
    if (input.itemIds) {
      await tx.delete(supplierItems).where(eq(supplierItems.supplierId, sid));
      if (input.itemIds.length) await tx.insert(supplierItems).values([...new Set(input.itemIds)].map((itemId) => ({ supplierId: sid!, itemId })));
    }
    return sid;
  });
}

/** Raw database timestamps ("2026-11-22 12:37:00+00") are not readable by every browser. */
const iso = (v: string | null | undefined) => (v ? new Date(v).toISOString() : null);

export async function listSuppliers() {
  const rows = await db.select().from(suppliers).orderBy(asc(suppliers.name));
  const links = await db.select({ supplierId: supplierItems.supplierId, itemId: supplierItems.itemId, nameAr: stockItems.nameAr, nameEn: stockItems.nameEn }).from(supplierItems).innerJoin(stockItems, eq(stockItems.id, supplierItems.itemId));
  const stats = await db
    .select({ supplierId: stockReceipts.supplierId, receipts: sql<number>`count(*)::int`, total: sql<number>`coalesce(sum(${stockReceipts.total}), 0)::int`, last: sql<string | null>`max(${stockReceipts.createdAt})` })
    .from(stockReceipts)
    .groupBy(stockReceipts.supplierId);
  return rows.map((s) => ({
    ...s,
    items: links.filter((l) => l.supplierId === s.id).map(({ itemId, nameAr, nameEn }) => ({ itemId, nameAr, nameEn })),
    receipts: stats.find((x) => x.supplierId === s.id)?.receipts ?? 0,
    totalFils: stats.find((x) => x.supplierId === s.id)?.total ?? 0,
    lastReceiptAt: iso(stats.find((x) => x.supplierId === s.id)?.last),
  }));
}

/** Receipt history (newest first) with supplier, site and lines. */
export async function listReceipts(filter: { supplierId?: number; branchId?: number | null; limit?: number } = {}) {
  const conds = [];
  if (filter.supplierId) conds.push(eq(stockReceipts.supplierId, filter.supplierId));
  if (filter.branchId) conds.push(eq(stockReceipts.branchId, filter.branchId));
  return db.query.stockReceipts.findMany({
    where: conds.length ? and(...conds) : undefined,
    orderBy: [desc(stockReceipts.createdAt)],
    limit: Math.min(filter.limit ?? 50, 200),
    with: { lines: { with: { item: { columns: { nameAr: true, nameEn: true, baseUnit: true, purchaseUnitAr: true, purchaseUnitEn: true } } } }, supplier: { columns: { name: true } }, branch: { columns: { nameAr: true, nameEn: true } } },
  });
}

// --- locations ----------------------------------------------------------------------------------

export const COLD_TYPES = ["fridge", "freezer", "display"] as const;
export const isColdType = (type: string) => (COLD_TYPES as readonly string[]).includes(type);

export const locationSchema = z.object({
  branchId: id,
  nameAr: z.string().trim().min(1).max(80),
  nameEn: z.string().trim().min(1).max(80),
  type: z.enum(["fridge", "freezer", "display", "dry", "bar"]),
  tempMin: z.number().min(-40).max(30).nullable(),
  tempMax: z.number().min(-40).max(30).nullable(),
  active: z.boolean().optional(),
});

/** Stock still sitting at a location: items and total qty rows (any non-zero batch counts). */
async function stockAtLocation(tx: DbOrTx, locationId: number) {
  const [row] = await tx
    .select({ items: sql<number>`count(distinct ${stockBatches.itemId})::int`, batches: sql<number>`count(*)::int` })
    .from(stockBatches)
    .where(and(eq(stockBatches.locationId, locationId), ne(stockBatches.qty, 0)));
  return { items: Number(row?.items ?? 0), batches: Number(row?.batches ?? 0) };
}

/**
 * Creates or updates a storage location of a site. Cold types (fridge/freezer/display) need a
 * temperature range; dry stores and bars never have one. A location that still holds stock can't
 * be deactivated (move the stock first). Deactivating clears it as an item's default location
 * (those items fall back to the site's first active location).
 */
export async function saveLocation(actor: Actor, locationId: number | null, input: z.infer<typeof locationSchema>) {
  assertRole(actor, INVENTORY_ROLES);
  assertBranch(actor, input.branchId);
  const cold = isColdType(input.type);
  const tempMin = cold ? input.tempMin : null;
  const tempMax = cold ? input.tempMax : null;
  if (cold && (tempMin === null || tempMax === null)) throw invalid("range_required", "Cold locations need a min and max temperature");
  if (tempMin !== null && tempMax !== null && tempMin > tempMax) throw invalid("invalid_range", "Min is above max");
  const values = { branchId: input.branchId, nameAr: input.nameAr, nameEn: input.nameEn, type: input.type, tempMin, tempMax, active: input.active ?? true };
  return db.transaction(async (tx) => {
    const [site] = await tx.select({ id: branches.id }).from(branches).where(eq(branches.id, input.branchId));
    if (!site) throw notFound("branch", { branchId: input.branchId });
    if (locationId === null) {
      const [{ max }] = await tx.select({ max: sql<number>`coalesce(max(${storageLocations.sort}), -1)::int` }).from(storageLocations).where(eq(storageLocations.branchId, input.branchId));
      const [row] = await tx.insert(storageLocations).values({ ...values, sort: max + 1 }).returning();
      return row;
    }
    const [current] = await tx.select().from(storageLocations).where(eq(storageLocations.id, locationId)).for("update");
    if (!current) throw notFound("location", { locationId });
    assertBranch(actor, current.branchId);
    if (current.branchId !== input.branchId) throw invalid("invalid_location", "A location can't move to another site", { locationId });
    if (current.active && !values.active) {
      const held = await stockAtLocation(tx, locationId);
      if (held.batches > 0) throw conflict("location_has_stock", "Move the stock out of this location first", { items: held.items });
      await tx.update(stockItemSites).set({ defaultLocationId: null }).where(eq(stockItemSites.defaultLocationId, locationId));
    }
    const [row] = await tx.update(storageLocations).set(values).where(eq(storageLocations.id, locationId)).returning();
    return row;
  });
}

export const reorderSchema = z.object({ branchId: id, ids: z.array(id).min(1).max(100) });

/** Sets the display order of a site's locations (ids in the new order; others keep coming after). */
export async function reorderLocations(actor: Actor, input: z.infer<typeof reorderSchema>) {
  assertRole(actor, INVENTORY_ROLES);
  assertBranch(actor, input.branchId);
  return db.transaction(async (tx) => {
    const rows = await tx.select({ id: storageLocations.id }).from(storageLocations).where(eq(storageLocations.branchId, input.branchId)).orderBy(asc(storageLocations.sort), asc(storageLocations.id));
    const known = new Set(rows.map((r) => r.id));
    for (const lid of input.ids) if (!known.has(lid)) throw invalid("invalid_location", "Location is not at this site", { locationId: lid });
    const order = [...new Set(input.ids), ...rows.map((r) => r.id).filter((x) => !input.ids.includes(x))];
    for (const [sort, lid] of order.entries()) await tx.update(storageLocations).set({ sort }).where(eq(storageLocations.id, lid));
    return tx.select().from(storageLocations).where(eq(storageLocations.branchId, input.branchId)).orderBy(asc(storageLocations.sort), asc(storageLocations.id));
  });
}

export type LocationAdminRow = typeof storageLocations.$inferSelect & { items: number; batches: number; valueFils: number; defaults: number; expiringSoon: number };

/** Locations of a site for the admin "locations" tab: with what they hold and how many items default to them. */
export async function locationsAdmin(branchId: number): Promise<LocationAdminRow[]> {
  const locs = await db.select().from(storageLocations).where(eq(storageLocations.branchId, branchId)).orderBy(asc(storageLocations.sort), asc(storageLocations.id));
  if (!locs.length) return [];
  const held = await db.execute<{ location_id: number; items: number; batches: number; value: number; soon: number }>(sql`
    select b.location_id, count(distinct b.item_id)::int items, count(*)::int batches,
      coalesce(sum(greatest(b.qty, 0) * i.cost_mf), 0)::float8 / 1000 value,
      count(*) filter (where b.qty > 0 and b.expires_on is not null and b.expires_on <= (now() at time zone 'Asia/Amman')::date + 1)::int soon
    from stock_batches b join stock_items i on i.id = b.item_id
    where b.branch_id = ${branchId} and b.qty <> 0 and b.location_id is not null group by b.location_id`);
  const defaults = await db
    .select({ loc: stockItemSites.defaultLocationId, n: sql<number>`count(*)::int` })
    .from(stockItemSites)
    .where(eq(stockItemSites.branchId, branchId))
    .groupBy(stockItemSites.defaultLocationId);
  return locs.map((l) => {
    const h = held.rows.find((r) => r.location_id === l.id);
    return { ...l, items: Number(h?.items ?? 0), batches: Number(h?.batches ?? 0), valueFils: Math.round(Number(h?.value ?? 0)), expiringSoon: Number(h?.soon ?? 0), defaults: Number(defaults.find((d) => d.loc === l.id)?.n ?? 0) };
  });
}

/** Items set up at a site with their par and default location (the locations tab's "where it's taken from" list). */
export async function itemDefaults(branchId: number) {
  const rows = await db.execute<{ item_id: number; name_ar: string; name_en: string; category: string; base_unit: "g" | "ml" | "pcs"; par: number; default_location_id: number | null; on_hand: number; held_at: number[] | null }>(sql`
    select s.item_id, i.name_ar, i.name_en, i.category, i.base_unit, s.par::float8 par, s.default_location_id,
      coalesce((select sum(b.qty) from stock_batches b where b.item_id = s.item_id and b.branch_id = s.branch_id), 0)::float8 on_hand,
      (select array_agg(distinct b.location_id) from stock_batches b where b.item_id = s.item_id and b.branch_id = s.branch_id and b.qty <> 0 and b.location_id is not null) held_at
    from stock_item_sites s join stock_items i on i.id = s.item_id
    where s.branch_id = ${branchId} and i.active and i.track
    order by i.category, i.name_ar`);
  return rows.rows.map((r) => ({ itemId: r.item_id, nameAr: r.name_ar, nameEn: r.name_en, category: r.category, baseUnit: r.base_unit, par: round4(Number(r.par)), defaultLocationId: r.default_location_id, onHand: round4(Number(r.on_hand)), heldAt: r.held_at ?? [] }));
}

// --- recipes ------------------------------------------------------------------------------------

async function costMap(): Promise<Map<number, number>> {
  const rows = await db.select({ id: stockItems.id, costMf: stockItems.costMf }).from(stockItems);
  return new Map(rows.map((r) => [r.id, r.costMf]));
}

export type RecipeProductRow = {
  id: number;
  nameAr: string;
  nameEn: string;
  image: string | null;
  categoryId: number;
  categoryAr: string;
  categoryEn: string;
  hasRecipe: boolean;
  lineCount: number;
  sizes: { id: number | null; nameAr: string; nameEn: string; price: number; cost: number; marginPct: number; foodCostPct: number }[];
};

/** Every product with its recipe status and, per size, cost and margin (the "margins" report too). */
export async function listRecipeProducts(): Promise<RecipeProductRow[]> {
  const [{ taxRate }, costs] = await Promise.all([getSettings(), costMap()]);
  const rows = await db.query.products.findMany({
    orderBy: [asc(products.categoryId), asc(products.sort)],
    with: { category: { columns: { nameAr: true, nameEn: true, sort: true } }, sizes: { orderBy: (z, { asc }) => [asc(z.sort), asc(z.id)] } },
  });
  const lines = await db.select({ productId: recipeLines.productId, sizeId: recipeLines.sizeId, itemId: recipeLines.itemId, qty: recipeLines.qty }).from(recipeLines);
  const byProduct = new Map<number, typeof lines>();
  for (const l of lines) byProduct.set(l.productId, [...(byProduct.get(l.productId) ?? []), l]);
  return rows
    .sort((a, b) => a.category.sort - b.category.sort || a.sort - b.sort)
    .map((p) => {
      const pl = byProduct.get(p.id) ?? [];
      const sizeList = p.sizes.length ? p.sizes.map((z) => ({ id: z.id as number | null, nameAr: z.nameAr, nameEn: z.nameEn, price: z.price })) : [{ id: null, nameAr: "", nameEn: "", price: p.price }];
      return {
        id: p.id,
        nameAr: p.nameAr,
        nameEn: p.nameEn,
        image: p.image,
        categoryId: p.categoryId,
        categoryAr: p.category.nameAr,
        categoryEn: p.category.nameEn,
        hasRecipe: pl.length > 0,
        lineCount: pl.length,
        sizes: sizeList.map((z) => {
          const cost = requirementCost(requirementsFor({ lines: pl, sizeId: z.id, effects: [], qty: 1 }), costs);
          const m = marginFor(z.price, cost, taxRate);
          return { ...z, cost, marginPct: m.marginPct, foodCostPct: m.foodCostPct };
        }),
      };
    });
}

/** The recipe editor's data for one product. */
export async function getRecipe(productId: number) {
  const p = await db.query.products.findFirst({
    where: eq(products.id, productId),
    with: {
      category: { columns: { nameAr: true, nameEn: true } },
      sizes: { orderBy: (z, { asc }) => [asc(z.sort), asc(z.id)] },
      optionGroups: { orderBy: (g, { asc }) => [asc(g.sort), asc(g.id)], with: { options: { orderBy: (o, { asc }) => [asc(o.sort), asc(o.id)] } } },
    },
  });
  if (!p) throw notFound("product", { productId });
  const lines = await db.select().from(recipeLines).where(eq(recipeLines.productId, productId)).orderBy(asc(recipeLines.sort), asc(recipeLines.id));
  const optionIds = p.optionGroups.flatMap((g) => g.options.map((o) => o.id));
  const effects = optionIds.length ? await db.select().from(optionEffects).where(inArray(optionEffects.optionId, optionIds)) : [];
  return {
    product: {
      id: p.id,
      nameAr: p.nameAr,
      nameEn: p.nameEn,
      image: p.image,
      price: p.price,
      categoryAr: p.category.nameAr,
      categoryEn: p.category.nameEn,
      sizes: p.sizes.map((z) => ({ id: z.id, nameAr: z.nameAr, nameEn: z.nameEn, price: z.price })),
      optionGroups: p.optionGroups.map((g) => ({ id: g.id, nameAr: g.nameAr, nameEn: g.nameEn, options: g.options.map((o) => ({ id: o.id, nameAr: o.nameAr, nameEn: o.nameEn, price: o.price })) })),
    },
    lines: lines.map((l) => ({ id: l.id, sizeId: l.sizeId, itemId: l.itemId, qty: l.qty })),
    effects: effects.map((e) => ({ id: e.id, optionId: e.optionId, kind: e.kind, itemId: e.itemId, replacesItemId: e.replacesItemId, qty: e.qty })),
  };
}

export const recipeSchema = z.object({
  lines: z.array(z.object({ sizeId: id.nullable(), itemId: id, qty: qtyNum })).max(200),
});

/** Replaces a product's recipe lines. Re-checks availability everywhere (a new recipe can hide or show it). */
export async function saveRecipe(actor: Actor, productId: number, input: z.infer<typeof recipeSchema>) {
  assertRole(actor, MASTER_ROLES);
  await db.transaction(async (tx) => {
    const [p] = await tx.select({ id: products.id }).from(products).where(eq(products.id, productId));
    if (!p) throw notFound("product", { productId });
    const sizeIds = new Set((await tx.select({ id: productSizes.id }).from(productSizes).where(eq(productSizes.productId, productId))).map((s) => s.id));
    for (const l of input.lines) if (l.sizeId !== null && !sizeIds.has(l.sizeId)) throw invalid("invalid_size", "Size does not belong to this product", { sizeId: l.sizeId });
    await tx.delete(recipeLines).where(eq(recipeLines.productId, productId));
    const keep = input.lines.filter((l) => l.qty > 0);
    if (keep.length) await tx.insert(recipeLines).values(keep.map((l, sort) => ({ productId, sizeId: l.sizeId, itemId: l.itemId, qty: round4(l.qty), sort })));
  });
  await recheckAllStores();
  return getRecipe(productId);
}

/** Copies one size's lines to another size, scaled by `factor` (replaces the target size's own lines). */
export async function copyRecipeSize(actor: Actor, productId: number, input: { fromSizeId: number; toSizeId: number; factor: number }) {
  assertRole(actor, MASTER_ROLES);
  if (!(input.factor > 0 && input.factor <= 10)) throw invalid("invalid_factor", "Factor must be between 0 and 10");
  const current = await getRecipe(productId);
  const from = current.lines.filter((l) => l.sizeId === input.fromSizeId);
  if (!from.length) throw invalid("empty_recipe", "The source size has no lines of its own");
  const others = current.lines.filter((l) => l.sizeId !== input.toSizeId);
  const units = await db.select({ id: stockItems.id, unit: stockItems.baseUnit }).from(stockItems).where(inArray(stockItems.id, from.map((l) => l.itemId)));
  const pieces = new Set(units.filter((u) => u.unit === "pcs").map((u) => u.id));
  const copied = scaleLines(from, input.factor, (l) => pieces.has(l.itemId)).map((l) => ({ ...l, sizeId: input.toSizeId }));
  return saveRecipe(actor, productId, { lines: [...others, ...copied].map((l) => ({ sizeId: l.sizeId, itemId: l.itemId, qty: l.qty })) });
}

export const effectsSchema = z.object({
  effects: z
    .array(z.object({ kind: z.enum(["add", "replace"]), itemId: id, replacesItemId: id.nullable().optional(), qty: qtyNum.nullable().optional() }))
    .max(10),
});

/** Replaces an option's stock effects. */
export async function saveOptionEffects(actor: Actor, optionId: number, input: z.infer<typeof effectsSchema>) {
  assertRole(actor, MASTER_ROLES);
  const [o] = await db.select({ id: options.id }).from(options).where(eq(options.id, optionId));
  if (!o) throw notFound("option", { optionId });
  for (const e of input.effects) {
    if (e.kind === "replace" && !e.replacesItemId) throw invalid("invalid_effect", "Pick the ingredient to replace");
    if (e.kind === "add" && !(e.qty && e.qty > 0)) throw invalid("invalid_effect", "Add needs a quantity");
  }
  await db.transaction(async (tx) => {
    await tx.delete(optionEffects).where(eq(optionEffects.optionId, optionId));
    if (input.effects.length) {
      await tx.insert(optionEffects).values(input.effects.map((e) => ({ optionId, kind: e.kind, itemId: e.itemId, replacesItemId: e.kind === "replace" ? (e.replacesItemId ?? null) : null, qty: e.qty ?? null })));
    }
  });
  return db.select().from(optionEffects).where(eq(optionEffects.optionId, optionId));
}

/** Copies one option's effects to every option with the same English name in the same kind of group (e.g. "Oat Milk" everywhere). */
export async function applyEffectsToSameOptions(actor: Actor, optionId: number) {
  assertRole(actor, MASTER_ROLES);
  const [src] = await db.select({ nameEn: options.nameEn, groupName: optionGroups.nameEn }).from(options).innerJoin(optionGroups, eq(optionGroups.id, options.groupId)).where(eq(options.id, optionId));
  if (!src) throw notFound("option", { optionId });
  const effects = await db.select().from(optionEffects).where(eq(optionEffects.optionId, optionId));
  const twins = await db.select({ id: options.id }).from(options).innerJoin(optionGroups, eq(optionGroups.id, options.groupId)).where(and(eq(options.nameEn, src.nameEn), eq(optionGroups.nameEn, src.groupName)));
  const targets = twins.map((t) => t.id).filter((x) => x !== optionId);
  if (!targets.length) return 0;
  await db.transaction(async (tx) => {
    await tx.delete(optionEffects).where(inArray(optionEffects.optionId, targets));
    if (effects.length) await tx.insert(optionEffects).values(targets.flatMap((t) => effects.map((e) => ({ optionId: t, kind: e.kind, itemId: e.itemId, replacesItemId: e.replacesItemId, qty: e.qty }))));
  });
  return targets.length;
}

// --- prep recipes -------------------------------------------------------------------------------

export async function listPreps() {
  const [preps, lines, costs, items] = await Promise.all([
    db.select().from(prepRecipes),
    db.select().from(prepRecipeLines),
    costMap(),
    db.select({ id: stockItems.id, nameAr: stockItems.nameAr, nameEn: stockItems.nameEn, baseUnit: stockItems.baseUnit }).from(stockItems),
  ]);
  const name = new Map(items.map((i) => [i.id, i]));
  return preps.map((p) => {
    const pl = lines.filter((l) => l.prepId === p.id);
    return {
      ...p,
      output: name.get(p.outputItemId)!,
      unitCostMf: prepUnitCostMf(pl, p.yieldQty, costs),
      lines: pl.map((l) => ({ ...l, item: name.get(l.itemId)!, costFils: (l.qty * (costs.get(l.itemId) ?? 0)) / 1000 })),
    };
  });
}

export const prepSchema = z.object({
  yieldQty: z.number().positive().max(1_000_000),
  note: z.string().trim().max(300).nullable().optional(),
  lines: z.array(z.object({ itemId: id, qty: qtyNum })).min(1).max(50),
});

/** Creates or replaces the prep recipe of an output item (marks the item as prepared). */
export async function savePrep(actor: Actor, outputItemId: number, input: z.infer<typeof prepSchema>) {
  assertRole(actor, MASTER_ROLES);
  if (input.lines.some((l) => l.itemId === outputItemId)) throw invalid("invalid_prep", "An item can't be its own ingredient");
  await db.transaction(async (tx) => {
    const [item] = await tx.select({ id: stockItems.id }).from(stockItems).where(eq(stockItems.id, outputItemId));
    if (!item) throw notFound("stock_item", { itemId: outputItemId });
    const [prep] = await tx
      .insert(prepRecipes)
      .values({ outputItemId, yieldQty: round4(input.yieldQty), note: input.note ?? null })
      .onConflictDoUpdate({ target: prepRecipes.outputItemId, set: { yieldQty: round4(input.yieldQty), note: input.note ?? null } })
      .returning();
    await tx.delete(prepRecipeLines).where(eq(prepRecipeLines.prepId, prep.id));
    await tx.insert(prepRecipeLines).values(input.lines.filter((l) => l.qty > 0).map((l) => ({ prepId: prep.id, itemId: l.itemId, qty: round4(l.qty) })));
    await tx.update(stockItems).set({ isPrepared: true }).where(eq(stockItems.id, outputItemId));
  });
  return listPreps();
}

/** Re-checks auto-hide at every store branch (after recipe edits). */
export async function recheckAllStores() {
  const rows = await db.select({ id: branches.id }).from(branches).where(eq(branches.kind, "store"));
  for (const b of rows) {
    try {
      await recomputeAvailability(b.id);
    } catch (err) {
      console.error("[stock] recheck failed", err);
    }
  }
}

/** Item catalog for pickers: id, names, unit, cost, category. */
export async function itemCatalog() {
  return db
    .select({ id: stockItems.id, nameAr: stockItems.nameAr, nameEn: stockItems.nameEn, baseUnit: stockItems.baseUnit, costMf: stockItems.costMf, category: stockItems.category, isPrepared: stockItems.isPrepared, track: stockItems.track, purchaseUnitAr: stockItems.purchaseUnitAr, purchaseUnitEn: stockItems.purchaseUnitEn, purchaseFactor: stockItems.purchaseFactor, shelfLifeDays: stockItems.shelfLifeDays })
    .from(stockItems)
    .where(eq(stockItems.active, true))
    .orderBy(asc(stockItems.category), asc(stockItems.nameAr));
}

export type EffectRow = EffectLite & { optionId: number };
