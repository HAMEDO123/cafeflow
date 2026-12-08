import "server-only";
import { and, asc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { db, type DbOrTx, type Tx } from "@/db";
import {
  branches,
  optionEffects,
  orderItems,
  productBranchOff,
  products,
  productSizes,
  productStockOut,
  recipeLines,
  saleDeductions,
  stockBatches,
  stockItems,
  stockItemSites,
  stockMovements,
  storageLocations,
  type MovementType,
  type WasteReason,
} from "@/db/schema";
import { emit } from "./bus";
import { invalidateMenu } from "./menu";
import { outIngredients, planConsumption, requirementsFor, round4, type EffectLite, type RecipeLineLite } from "./stock-math";

/**
 * Stock core: batches and movements, sale deduction / reversal (called from orders.ts) and
 * auto-hide. Every stock change goes through consume() or addStock(), which write one movement
 * row per batch touched.
 *
 * Sales never fail because of stock: deductions run inside a SAVEPOINT of the order's
 * transaction and any error is logged and swallowed (the item then has no sale_deductions row,
 * so reconcileSaleDeductions() can deduct it later). sale_deductions makes them idempotent.
 */

export type StockTouch = { branchId: number; itemIds: number[] };

type MoveRef = {
  type: MovementType;
  refType?: string | null;
  refId?: string | number | null;
  orderItemId?: number | null;
  staffId?: number | null;
  reason?: WasteReason | null;
  note?: string | null;
};

const ref = (r: MoveRef) => ({
  type: r.type,
  refType: r.refType ?? null,
  refId: r.refId == null ? null : String(r.refId),
  orderItemId: r.orderItemId ?? null,
  staffId: r.staffId ?? null,
  reason: r.reason ?? null,
  note: r.note ?? null,
});

/**
 * The location an item is taken from / put into at a site: its default (when still active), else
 * the site's first active location.
 */
export async function defaultLocationFor(tx: DbOrTx, itemId: number, branchId: number): Promise<number | null> {
  const [site] = await tx
    .select({ loc: stockItemSites.defaultLocationId, active: storageLocations.active })
    .from(stockItemSites)
    .leftJoin(storageLocations, eq(storageLocations.id, stockItemSites.defaultLocationId))
    .where(and(eq(stockItemSites.itemId, itemId), eq(stockItemSites.branchId, branchId)));
  if (site?.loc && site.active) return site.loc;
  const [loc] = await tx
    .select({ id: storageLocations.id })
    .from(storageLocations)
    .where(and(eq(storageLocations.branchId, branchId), eq(storageLocations.active, true)))
    .orderBy(asc(storageLocations.sort), asc(storageLocations.id))
    .limit(1);
  return loc?.id ?? null;
}

async function itemCost(tx: DbOrTx, itemId: number): Promise<number> {
  const [row] = await tx.select({ cost: stockItems.costMf }).from(stockItems).where(eq(stockItems.id, itemId));
  return row?.cost ?? 0;
}

export type ConsumeInput = MoveRef & {
  itemId: number;
  branchId: number;
  qty: number;
  /** Only take from this location (waste from a fridge, counts). */
  locationId?: number | null;
  /** Only take from this batch. */
  batchId?: number | null;
  unitCostMf?: number;
};
export type ConsumeResult = { taken: { batchId: number | null; locationId: number | null; qty: number; expiresOn: string | null }[]; deficit: number };

/**
 * Takes qty out of a site: FIFO by expiry, default location first. What cannot be covered is
 * booked on a deficit batch (negative stock).
 */
export async function consume(tx: Tx, input: ConsumeInput): Promise<ConsumeResult> {
  const qty = round4(input.qty);
  if (qty <= 0) return { taken: [], deficit: 0 };
  const unitCostMf = input.unitCostMf ?? (await itemCost(tx, input.itemId));
  const conds = [eq(stockBatches.itemId, input.itemId), eq(stockBatches.branchId, input.branchId)];
  if (input.batchId) conds.push(eq(stockBatches.id, input.batchId));
  else if (input.locationId) conds.push(eq(stockBatches.locationId, input.locationId));
  const batches = await tx.select().from(stockBatches).where(and(...conds)).for("update");
  const defaultLoc = input.locationId ?? (await defaultLocationFor(tx, input.itemId, input.branchId));
  const plan = planConsumption(batches, qty, defaultLoc);

  const taken: ConsumeResult["taken"] = [];
  const emptied: number[] = [];
  for (const t of plan.takes) {
    const b = batches.find((x) => x.id === t.batchId)!;
    const left = round4(b.qty - t.qty);
    await tx.update(stockBatches).set({ qty: left }).where(eq(stockBatches.id, b.id));
    await tx.insert(stockMovements).values({ itemId: input.itemId, branchId: input.branchId, locationId: b.locationId, batchId: b.id, qty: -t.qty, unitCostMf, ...ref(input) });
    if (left === 0) emptied.push(b.id);
    taken.push({ batchId: b.id, locationId: b.locationId, qty: t.qty, expiresOn: b.expiresOn });
  }
  if (plan.deficit > 0) {
    const loc = input.batchId ? (batches[0]?.locationId ?? defaultLoc) : defaultLoc;
    const existing = batches.find((b) => b.qty <= 0 && b.locationId === loc && b.source === "deficit");
    let batchId: number;
    if (existing) {
      batchId = existing.id;
      await tx.update(stockBatches).set({ qty: round4(existing.qty - plan.deficit) }).where(eq(stockBatches.id, existing.id));
    } else {
      const [row] = await tx
        .insert(stockBatches)
        .values({ itemId: input.itemId, branchId: input.branchId, locationId: loc, qty: -plan.deficit, costMf: unitCostMf, source: "deficit" })
        .returning({ id: stockBatches.id });
      batchId = row.id;
    }
    await tx.insert(stockMovements).values({ itemId: input.itemId, branchId: input.branchId, locationId: loc, batchId, qty: -plan.deficit, unitCostMf, ...ref(input) });
    taken.push({ batchId, locationId: loc, qty: plan.deficit, expiresOn: null });
  }
  // Empty batches go away (their movements keep the location; batch_id becomes null).
  if (emptied.length) await tx.delete(stockBatches).where(and(inArray(stockBatches.id, emptied), eq(stockBatches.qty, 0)));
  return { taken, deficit: plan.deficit };
}

export type AddInput = MoveRef & {
  itemId: number;
  branchId: number;
  qty: number;
  locationId?: number | null;
  costMf?: number;
  expiresOn?: string | null;
  /** receipt | transfer | production | opening | count | return */
  source: string;
  sourceRef?: string | null;
  receivedAt?: Date;
};

/** Puts qty into a site. Deficits (negative batches) at the site are filled first. Returns the new batch id, if any. */
export async function addStock(tx: Tx, input: AddInput): Promise<{ batchId: number | null }> {
  let left = round4(input.qty);
  if (left <= 0) return { batchId: null };
  const costMf = input.costMf ?? (await itemCost(tx, input.itemId));
  const locationId = input.locationId ?? (await defaultLocationFor(tx, input.itemId, input.branchId));
  const deficits = await tx
    .select()
    .from(stockBatches)
    .where(
      and(
        eq(stockBatches.itemId, input.itemId),
        eq(stockBatches.branchId, input.branchId),
        lt(stockBatches.qty, 0),
        // A count or a move is about one shelf: it must not disappear into another shelf's deficit.
        (input.type === "count_adjust" || input.type === "move") && locationId !== null ? eq(stockBatches.locationId, locationId) : undefined,
      ),
    )
    .orderBy(asc(stockBatches.id))
    .for("update");
  const filled: number[] = [];
  let lastBatch: number | null = null;
  for (const d of deficits) {
    if (left <= 0) break;
    const fill = round4(Math.min(-d.qty, left));
    const after = round4(d.qty + fill);
    await tx.update(stockBatches).set({ qty: after }).where(eq(stockBatches.id, d.id));
    await tx.insert(stockMovements).values({ itemId: input.itemId, branchId: input.branchId, locationId: d.locationId, batchId: d.id, qty: fill, unitCostMf: costMf, ...ref(input) });
    if (after === 0) filled.push(d.id);
    lastBatch = d.id;
    left = round4(left - fill);
  }
  if (left > 0) {
    const [row] = await tx
      .insert(stockBatches)
      .values({
        itemId: input.itemId,
        branchId: input.branchId,
        locationId,
        qty: left,
        costMf,
        expiresOn: input.expiresOn ?? null,
        source: input.source,
        sourceRef: input.sourceRef ?? null,
        ...(input.receivedAt ? { receivedAt: input.receivedAt } : {}),
      })
      .returning({ id: stockBatches.id });
    await tx.insert(stockMovements).values({ itemId: input.itemId, branchId: input.branchId, locationId, batchId: row.id, qty: left, unitCostMf: costMf, ...ref(input) });
    lastBatch = row.id;
  }
  if (filled.length) await tx.delete(stockBatches).where(and(inArray(stockBatches.id, filled), eq(stockBatches.qty, 0)));
  return { batchId: left > 0 ? lastBatch : null };
}

/** On-hand quantity per item at a site (all locations). */
export async function onHandAt(tx: DbOrTx, branchId: number, itemIds?: number[]): Promise<Map<number, number>> {
  const conds = [eq(stockBatches.branchId, branchId)];
  if (itemIds) {
    if (itemIds.length === 0) return new Map();
    conds.push(inArray(stockBatches.itemId, itemIds));
  }
  const rows = await tx
    .select({ itemId: stockBatches.itemId, qty: sql<number>`coalesce(sum(${stockBatches.qty}), 0)::float8` })
    .from(stockBatches)
    .where(and(...conds))
    .groupBy(stockBatches.itemId);
  return new Map(rows.map((r) => [r.itemId, round4(Number(r.qty))]));
}

// --- sales --------------------------------------------------------------------------------------

type SaleItem = { id: number; productId: number | null; size: { id: number } | null; options: { id: number }[]; qty: number };

/** Requirements per order item (base units per stock item), from recipes and option effects. */
export async function saleRequirements(tx: DbOrTx, items: SaleItem[]): Promise<Map<number, Map<number, number>>> {
  const productIds = [...new Set(items.map((i) => i.productId).filter((x): x is number => x != null))];
  const optionIds = [...new Set(items.flatMap((i) => i.options.map((o) => o.id)))];
  const lines = productIds.length
    ? await tx.select({ productId: recipeLines.productId, sizeId: recipeLines.sizeId, itemId: recipeLines.itemId, qty: recipeLines.qty }).from(recipeLines).where(inArray(recipeLines.productId, productIds))
    : [];
  const effects = optionIds.length ? await tx.select().from(optionEffects).where(inArray(optionEffects.optionId, optionIds)) : [];
  const linesBy = new Map<number, RecipeLineLite[]>();
  for (const l of lines) linesBy.set(l.productId, [...(linesBy.get(l.productId) ?? []), l]);
  const effectsBy = new Map<number, EffectLite[]>();
  for (const e of effects) effectsBy.set(e.optionId, [...(effectsBy.get(e.optionId) ?? []), e]);
  const out = new Map<number, Map<number, number>>();
  for (const i of items) {
    if (i.productId == null) continue;
    const req = requirementsFor({
      lines: linesBy.get(i.productId) ?? [],
      sizeId: i.size?.id ?? null,
      effects: i.options.flatMap((o) => effectsBy.get(o.id) ?? []),
      qty: i.qty,
    });
    if (req.size) out.set(i.id, req);
  }
  return out;
}

async function trackedSet(tx: DbOrTx, itemIds: number[]): Promise<Map<number, { track: boolean; costMf: number }>> {
  if (!itemIds.length) return new Map();
  const rows = await tx.select({ id: stockItems.id, track: stockItems.track, costMf: stockItems.costMf }).from(stockItems).where(inArray(stockItems.id, itemIds));
  return new Map(rows.map((r) => [r.id, { track: r.track, costMf: r.costMf }]));
}

async function deductInside(tx: Tx, branchId: number, orderItemIds: number[], staffId: number | null): Promise<StockTouch | null> {
  const fresh = await tx
    .insert(saleDeductions)
    .values(orderItemIds.map((orderItemId) => ({ orderItemId, branchId })))
    .onConflictDoNothing()
    .returning({ id: saleDeductions.orderItemId });
  if (!fresh.length) return null;
  const rows = await tx
    .select({ id: orderItems.id, productId: orderItems.productId, size: orderItems.size, options: orderItems.options, qty: orderItems.qty })
    .from(orderItems)
    .where(inArray(orderItems.id, fresh.map((f) => f.id)));
  const reqs = await saleRequirements(tx, rows);
  const allItemIds = [...new Set([...reqs.values()].flatMap((m) => [...m.keys()]))];
  const info = await trackedSet(tx, allItemIds);
  // Lock batches in item-id order (avoids deadlocks between concurrent sales).
  const touched: number[] = [];
  for (const itemId of allItemIds.sort((a, b) => a - b)) {
    const meta = info.get(itemId);
    if (!meta?.track) continue;
    for (const [orderItemId, req] of reqs) {
      const q = req.get(itemId);
      if (!q) continue;
      await consume(tx, { itemId, branchId, qty: q, type: "sale", refType: "order_item", refId: orderItemId, orderItemId, staffId, unitCostMf: meta.costMf });
    }
    touched.push(itemId);
  }
  return touched.length ? { branchId, itemIds: touched } : null;
}

/**
 * Deducts accepted order items from the branch's stock, once per item (idempotent). Runs in a
 * savepoint of the caller's transaction; never throws.
 */
export async function deductSaleItems(tx: Tx, input: { branchId: number; orderItemIds: number[]; staffId?: number | null }): Promise<StockTouch | null> {
  if (!input.orderItemIds.length) return null;
  try {
    return await tx.transaction((sp) => deductInside(sp, input.branchId, input.orderItemIds, input.staffId ?? null));
  } catch (err) {
    console.error("[stock] sale deduction failed; will be retried by reconcileSaleDeductions()", err);
    return null;
  }
}

async function reverseInside(tx: Tx, branchId: number, orderItemIds: number[], staffId: number | null): Promise<StockTouch | null> {
  const reversed = await tx
    .update(saleDeductions)
    .set({ reversedAt: new Date() })
    .where(and(inArray(saleDeductions.orderItemId, orderItemIds), isNull(saleDeductions.reversedAt)))
    .returning({ id: saleDeductions.orderItemId });
  if (!reversed.length) return null;
  const moves = await tx
    .select()
    .from(stockMovements)
    .where(and(inArray(stockMovements.orderItemId, reversed.map((r) => r.id)), eq(stockMovements.type, "sale")))
    .orderBy(asc(stockMovements.itemId), asc(stockMovements.id));
  const touched = new Set<number>();
  for (const m of moves) {
    const back = round4(-m.qty);
    if (back <= 0) continue;
    const base = { itemId: m.itemId, branchId: m.branchId, type: "sale_reversal" as const, refType: "order_item", refId: m.orderItemId, orderItemId: m.orderItemId, staffId };
    const [batch] = m.batchId ? await tx.select().from(stockBatches).where(eq(stockBatches.id, m.batchId)).for("update") : [];
    if (batch && batch.qty >= 0) {
      await tx.update(stockBatches).set({ qty: round4(batch.qty + back) }).where(eq(stockBatches.id, batch.id));
      await tx.insert(stockMovements).values({ ...ref(base), itemId: m.itemId, branchId: m.branchId, locationId: batch.locationId, batchId: batch.id, qty: back, unitCostMf: m.unitCostMf });
    } else {
      // The batch is gone (or is a deficit): put it back like incoming stock (fills deficits first).
      await addStock(tx, { ...base, qty: back, locationId: m.locationId, costMf: m.unitCostMf, source: "return", sourceRef: `order_item:${m.orderItemId}` });
    }
    touched.add(m.itemId);
  }
  return touched.size ? { branchId, itemIds: [...touched] } : null;
}

/** Puts back what voided items took (sale_reversal). Idempotent; never throws. Refunds do NOT call this. */
export async function reverseSaleItems(tx: Tx, input: { branchId: number; orderItemIds: number[]; staffId?: number | null }): Promise<StockTouch | null> {
  if (!input.orderItemIds.length) return null;
  try {
    return await tx.transaction((sp) => reverseInside(sp, input.branchId, input.orderItemIds, input.staffId ?? null));
  } catch (err) {
    console.error("[stock] sale reversal failed", err);
    return null;
  }
}

/**
 * Items that were made and then voided (or their order cancelled): what they used can't go back on
 * the shelf, so their sale movements become waste ("voided") instead of being reversed.
 */
export async function wasteMadeItems(tx: Tx, input: { branchId: number; orderItemIds: number[]; staffId?: number | null }): Promise<StockTouch | null> {
  if (!input.orderItemIds.length) return null;
  const moved = await tx
    .update(stockMovements)
    .set({ type: "waste", reason: "voided", note: "voided after it was made", staffId: input.staffId ?? null })
    .where(and(inArray(stockMovements.orderItemId, input.orderItemIds), eq(stockMovements.type, "sale")))
    .returning({ itemId: stockMovements.itemId });
  return moved.length ? { branchId: input.branchId, itemIds: [...new Set(moved.map((m) => m.itemId))] } : null;
}

/** Merges two touches (same branch) into one. */
export function mergeTouch(a: StockTouch | null, b: StockTouch | null): StockTouch | null {
  if (!a) return b;
  if (!b) return a;
  return { branchId: a.branchId, itemIds: [...new Set([...a.itemIds, ...b.itemIds])] };
}

/**
 * Deducts accepted, non-void order items that have no deduction yet (e.g. after a failed
 * savepoint), from the last `days` days. Safe to run any time. Returns how many items it fixed
 * (items that now have a deduction marker).
 */
export async function reconcileSaleDeductions(opts: { branchId?: number; days?: number } = {}): Promise<number> {
  const days = opts.days ?? 2;
  const rows = await db.execute<{ id: number; branch_id: number }>(sql`
    select oi.id, o.branch_id from order_items oi
    join orders o on o.id = oi.order_id
    left join sale_deductions sd on sd.order_item_id = oi.id
    where sd.order_item_id is null and oi.status = 'accepted'
      and oi.created_at > now() - make_interval(days => ${days})
      ${opts.branchId ? sql`and o.branch_id = ${opts.branchId}` : sql``}`);
  const byBranch = new Map<number, number[]>();
  for (const r of rows.rows) byBranch.set(r.branch_id, [...(byBranch.get(r.branch_id) ?? []), r.id]);
  let n = 0;
  for (const [branchId, ids] of byBranch) {
    const touch = await db.transaction((tx) => deductSaleItems(tx, { branchId, orderItemIds: ids }));
    const [{ fixed }] = await db
      .select({ fixed: sql<number>`count(*)::int` })
      .from(saleDeductions)
      .where(inArray(saleDeductions.orderItemId, ids));
    n += Number(fixed);
    await afterStockChange(touch);
  }
  return n;
}

// --- auto-hide ----------------------------------------------------------------------------------

/**
 * Recomputes which products are auto-hidden at a store branch. With `itemIds`, only products
 * whose recipe uses those items (or that are hidden because of them) are re-checked.
 * Writes product_stock_out; on any change invalidates the menu (menu.updated) and emits
 * stock.availability. Returns the product ids hidden and shown.
 */
export async function recomputeAvailability(branchId: number, itemIds?: number[]): Promise<{ hidden: number[]; shown: number[] }> {
  const [branch] = await db.select().from(branches).where(eq(branches.id, branchId));
  if (!branch || branch.kind !== "store") return { hidden: [], shown: [] };
  const current = await db.select().from(productStockOut).where(eq(productStockOut.branchId, branchId));

  if (!branch.stockAutoHide) {
    if (!current.length) return { hidden: [], shown: [] };
    await db.delete(productStockOut).where(eq(productStockOut.branchId, branchId));
    const shown = current.map((c) => c.productId);
    invalidateMenu(branchId);
    emit({ type: "stock.availability", branchId, hidden: [], shown });
    return { hidden: [], shown };
  }

  let candidateIds: number[] | null = null;
  if (itemIds) {
    if (!itemIds.length) return { hidden: [], shown: [] };
    const using = await db.selectDistinct({ id: recipeLines.productId }).from(recipeLines).where(inArray(recipeLines.itemId, itemIds));
    const hiddenBy = current.filter((c) => c.itemIds.some((i) => itemIds.includes(i))).map((c) => c.productId);
    candidateIds = [...new Set([...using.map((u) => u.id), ...hiddenBy])];
    if (!candidateIds.length) return { hidden: [], shown: [] };
  }

  const lineRows = await db
    .select({ productId: recipeLines.productId, sizeId: recipeLines.sizeId, itemId: recipeLines.itemId, qty: recipeLines.qty })
    .from(recipeLines)
    .where(candidateIds ? inArray(recipeLines.productId, candidateIds) : undefined);
  const productIds = [...new Set([...lineRows.map((l) => l.productId), ...(candidateIds ?? [])])];
  const [sizeRows, offRows, activeRows] = productIds.length
    ? await Promise.all([
        db.select({ id: productSizes.id, productId: productSizes.productId }).from(productSizes).where(inArray(productSizes.productId, productIds)),
        db.select({ productId: productBranchOff.productId }).from(productBranchOff).where(and(eq(productBranchOff.branchId, branchId), inArray(productBranchOff.productId, productIds))),
        db.select({ id: products.id, active: products.active }).from(products).where(inArray(products.id, productIds)),
      ])
    : [[], [], []];
  const usedItemIds = [...new Set(lineRows.map((l) => l.itemId))];
  const [onHand, meta] = await Promise.all([onHandAt(db, branchId, usedItemIds), trackedSet(db, usedItemIds)]);
  const tracked = new Set([...meta].filter(([, m]) => m.track).map(([id]) => id));
  const off = new Set(offRows.map((r) => r.productId));
  const inactive = new Set(activeRows.filter((r) => !r.active).map((r) => r.id));

  const desired = new Map<number, number[]>();
  for (const pid of productIds) {
    if (off.has(pid) || inactive.has(pid)) continue;
    const lines = lineRows.filter((l) => l.productId === pid);
    const sizes = sizeRows.filter((s) => s.productId === pid).map((s) => s.id);
    const culprits = outIngredients(lines, sizes, onHand, tracked);
    if (culprits.length) desired.set(pid, culprits);
  }
  const scope = new Set(productIds);
  const currentInScope = current.filter((c) => scope.has(c.productId));
  const hidden = [...desired.keys()].filter((pid) => !currentInScope.some((c) => c.productId === pid));
  const shown = currentInScope.filter((c) => !desired.has(c.productId)).map((c) => c.productId);
  const changedCulprits = currentInScope.filter((c) => desired.has(c.productId) && desired.get(c.productId)!.join() !== [...c.itemIds].sort((a, b) => a - b).join());

  if (shown.length) await db.delete(productStockOut).where(and(eq(productStockOut.branchId, branchId), inArray(productStockOut.productId, shown)));
  if (hidden.length) await db.insert(productStockOut).values(hidden.map((productId) => ({ productId, branchId, itemIds: desired.get(productId)! }))).onConflictDoNothing();
  for (const c of changedCulprits) {
    await db.update(productStockOut).set({ itemIds: desired.get(c.productId)! }).where(and(eq(productStockOut.branchId, branchId), eq(productStockOut.productId, c.productId)));
  }
  if (hidden.length || shown.length) {
    invalidateMenu(branchId);
    emit({ type: "stock.availability", branchId, hidden, shown });
  }
  return { hidden, shown };
}

/** After a stock change commits: re-check availability. Never throws (a sale must not fail on it). */
export async function afterStockChange(touch: StockTouch | null): Promise<void> {
  if (!touch || !touch.itemIds.length) return;
  try {
    await recomputeAvailability(touch.branchId, touch.itemIds);
  } catch (err) {
    console.error("[stock] availability recompute failed", err);
  }
}

/** Product ids at a branch with a tracked ingredient below zero (POS manager badge). */
export async function negativeStockProducts(branchId: number): Promise<{ productId: number; itemIds: number[] }[]> {
  const neg = await db.execute<{ item_id: number }>(sql`
    select b.item_id from stock_batches b join stock_items i on i.id = b.item_id
    where b.branch_id = ${branchId} and i.track group by b.item_id having sum(b.qty) < 0`);
  const ids = neg.rows.map((r) => r.item_id);
  if (!ids.length) return [];
  const rows = await db.select({ productId: recipeLines.productId, itemId: recipeLines.itemId }).from(recipeLines).where(inArray(recipeLines.itemId, ids));
  const by = new Map<number, Set<number>>();
  for (const r of rows) by.set(r.productId, (by.get(r.productId) ?? new Set()).add(r.itemId));
  return [...by].map(([productId, s]) => ({ productId, itemIds: [...s] }));
}
