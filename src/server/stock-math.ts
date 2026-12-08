/**
 * Pure inventory math (no DB): recipe requirements with option effects, costing and margins,
 * FIFO-by-expiry consumption planning, moving-average cost, auto-hide decisions, reorder and
 * dispatch suggestions. Unit-tested in tests/stock-math.test.ts.
 *
 * Units: quantities are base units (g | ml | pcs). Costs are milli-fils (mf) per base unit;
 * 1 fils = 1000 mf. Money results are fractional fils unless a function says it rounds.
 */

export const MF_PER_FILS = 1000;
/** Stock at or below this counts as "out" (absorbs 4-decimal rounding, e.g. 12 x 1/12 of a cake). */
export const OUT_EPSILON = 0.005;

export const round4 = (n: number) => Math.round(n * 10000) / 10000;
export const isOut = (qty: number) => qty <= OUT_EPSILON;

/** Fractional fils for qty base units at costMf per unit. */
export const costFils = (qty: number, costMf: number) => (qty * costMf) / MF_PER_FILS;

/** Moving average cost after receiving. Negative or zero stock on hand restarts at the new cost. */
export function movingAverageMf(onHandQty: number, onHandCostMf: number, inQty: number, inCostMf: number): number {
  if (inQty <= 0) return onHandCostMf;
  const old = Math.max(0, onHandQty);
  if (old === 0) return Math.round(inCostMf);
  return Math.round((old * onHandCostMf + inQty * inCostMf) / (old + inQty));
}

/** Price per purchase unit (fils) -> cost per base unit (mf). */
export const purchasePriceToMf = (unitPriceFils: number, purchaseFactor: number) =>
  purchaseFactor > 0 ? Math.round((unitPriceFils * MF_PER_FILS) / purchaseFactor) : 0;

// --- recipes ------------------------------------------------------------------------------------

export type RecipeLineLite = { itemId: number; sizeId: number | null; qty: number };
export type EffectLite = { kind: "add" | "replace"; itemId: number; replacesItemId: number | null; qty: number | null };

/** Lines that apply to a size: the size's own lines plus the all-sizes (null) lines. */
export function linesForSize(lines: RecipeLineLite[], sizeId: number | null): RecipeLineLite[] {
  return lines.filter((l) => l.sizeId === null || l.sizeId === sizeId);
}

/**
 * Base-unit quantities one order line consumes: recipe for the size, then the chosen options'
 * effects (add, or replace one ingredient with another at the same or a given qty), times qty.
 */
export function requirementsFor(input: { lines: RecipeLineLite[]; sizeId: number | null; effects: EffectLite[]; qty: number }): Map<number, number> {
  const need = new Map<number, number>();
  const bump = (itemId: number, q: number) => need.set(itemId, (need.get(itemId) ?? 0) + q);
  for (const l of linesForSize(input.lines, input.sizeId)) bump(l.itemId, l.qty);
  // Replacements first (they look at the recipe as written), then additions.
  for (const e of input.effects.filter((x) => x.kind === "replace")) {
    if (e.replacesItemId == null || !need.has(e.replacesItemId)) continue;
    const replaced = need.get(e.replacesItemId)!;
    need.delete(e.replacesItemId);
    const q = e.qty ?? replaced;
    if (q > 0) bump(e.itemId, q);
  }
  for (const e of input.effects.filter((x) => x.kind === "add")) if (e.qty && e.qty > 0) bump(e.itemId, e.qty);
  const out = new Map<number, number>();
  for (const [id, q] of need) if (q > 0) out.set(id, round4(q * input.qty));
  return out;
}

/** Fractional fils of a requirement map at the given costs. */
export function requirementCost(req: Map<number, number>, costMfById: Map<number, number>): number {
  let total = 0;
  for (const [id, q] of req) total += costFils(q, costMfById.get(id) ?? 0);
  return total;
}

/** Cost per base unit (mf) of a prep recipe's output: sum of inputs / yield. */
export function prepUnitCostMf(lines: { itemId: number; qty: number }[], yieldQty: number, costMfById: Map<number, number>): number {
  if (yieldQty <= 0) return 0;
  const totalMf = lines.reduce((s, l) => s + l.qty * (costMfById.get(l.itemId) ?? 0), 0);
  return Math.round(totalMf / yieldQty);
}

export type Margin = { price: number; priceExTax: number; cost: number; profit: number; marginPct: number; foodCostPct: number };

/** Price is tax-inclusive fils; cost is fils. Margin and food cost are % of the price without tax. */
export function marginFor(priceFils: number, cost: number, taxRate = 8): Margin {
  const priceExTax = (priceFils * 100) / (100 + taxRate);
  const profit = priceExTax - cost;
  return {
    price: priceFils,
    priceExTax,
    cost,
    profit,
    marginPct: priceExTax > 0 ? (profit / priceExTax) * 100 : 0,
    foodCostPct: priceExTax > 0 ? (cost / priceExTax) * 100 : 0,
  };
}

/**
 * Copy lines from one size to another, scaled (e.g. small -> medium x 1.4). g/ml are rounded to 0.1
 * (small amounts keep their decimals); pieces (a cup, a lid, a slice) are copied as they are.
 */
export function scaleLines<T extends { qty: number }>(lines: T[], factor: number, isPieces: (line: T) => boolean = () => false): T[] {
  return lines.map((l) => {
    if (isPieces(l)) return l;
    const q = l.qty * factor;
    return { ...l, qty: q >= 1 ? Math.round(q * 10) / 10 : round4(q) };
  });
}

// --- FIFO consumption ---------------------------------------------------------------------------

export type BatchLite = { id: number; locationId: number | null; qty: number; expiresOn: string | null; receivedAt: Date | string };

/** Consumption order: the default location first, then earliest expiry (no expiry last), oldest first. */
export function consumptionOrder<T extends BatchLite>(batches: T[], defaultLocationId: number | null): T[] {
  const ts = (d: Date | string) => new Date(d).getTime();
  return [...batches].sort((a, b) => {
    const da = a.locationId === defaultLocationId && defaultLocationId != null ? 0 : 1;
    const dbb = b.locationId === defaultLocationId && defaultLocationId != null ? 0 : 1;
    if (da !== dbb) return da - dbb;
    if (a.expiresOn !== b.expiresOn) {
      if (a.expiresOn === null) return 1;
      if (b.expiresOn === null) return -1;
      return a.expiresOn < b.expiresOn ? -1 : 1;
    }
    return ts(a.receivedAt) - ts(b.receivedAt) || a.id - b.id;
  });
}

/** Which positive batches to take `need` from; `deficit` is what is left (stock goes negative). */
export function planConsumption(batches: BatchLite[], need: number, defaultLocationId: number | null): { takes: { batchId: number; qty: number }[]; deficit: number } {
  const takes: { batchId: number; qty: number }[] = [];
  let left = round4(need);
  for (const b of consumptionOrder(batches.filter((x) => x.qty > 0), defaultLocationId)) {
    if (left <= 0) break;
    const q = round4(Math.min(b.qty, left));
    if (q <= 0) continue;
    takes.push({ batchId: b.id, qty: q });
    left = round4(left - q);
  }
  return { takes, deficit: Math.max(0, left) };
}

// --- auto-hide ----------------------------------------------------------------------------------

/**
 * Tracked ingredients that make a product unavailable, or [] when it can be sold. A product with
 * sizes is out only when EVERY size has an out ingredient (e.g. 16oz cups out leaves small on sale).
 * Products without a recipe are never hidden.
 */
export function outIngredients(lines: RecipeLineLite[], sizeIds: number[], onHand: Map<number, number>, tracked: Set<number>): number[] {
  if (lines.length === 0) return [];
  const sizes: (number | null)[] = sizeIds.length ? sizeIds : [null];
  const culprits = new Set<number>();
  for (const size of sizes) {
    const sizeLines = linesForSize(lines, size).filter((l) => tracked.has(l.itemId) && l.qty > 0);
    const out = sizeLines.filter((l) => isOut(onHand.get(l.itemId) ?? 0)).map((l) => l.itemId);
    if (out.length === 0) return [];
    out.forEach((id) => culprits.add(id));
  }
  return [...culprits].sort((a, b) => a - b);
}

// --- planning -----------------------------------------------------------------------------------

export type StockLevel = "ok" | "low" | "out";
export const levelOf = (qty: number, par: number): StockLevel => (isOut(qty) ? "out" : qty < par ? "low" : "ok");

/** Days the stock lasts at the average daily usage (null = no usage). */
export const daysOfCover = (qty: number, avgDaily: number): number | null => (avgDaily > 0 ? Math.max(0, qty) / avgDaily : null);

/** Suggested order for an item under par: up to twice the par, in whole purchase units. */
export function reorderSuggestion(qty: number, par: number, purchaseFactor: number): { baseQty: number; purchaseQty: number } | null {
  if (par <= 0 || qty >= par) return null;
  const want = par * 2 - qty;
  const factor = purchaseFactor > 0 ? purchaseFactor : 1;
  const purchaseQty = Math.max(1, Math.ceil(want / factor - 1e-9));
  return { baseQty: round4(purchaseQty * factor), purchaseQty };
}

/** Bakery dispatch need for a branch: par minus what it has and what is already on the way. */
export const dispatchNeed = (par: number, onHand: number, inTransit: number) => Math.max(0, round4(par - Math.max(0, onHand) - inTransit));

/** Temperature check. Null range means not a cold location. */
export const tempInRange = (t: number, min: number | null, max: number | null) => (min === null || t >= min) && (max === null || t <= max);
