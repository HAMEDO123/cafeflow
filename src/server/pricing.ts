import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { productOffers, products, type OptionSnapshot, type SizeSnapshot } from "@/db/schema";
import { ammanNow, offerPercent, withOffer, type AmmanNow, type OfferRule } from "@/lib/offers";
import { AppError } from "./errors";

/**
 * Server-side line pricing. The client only says WHAT it wants (product, size, options, qty);
 * the price always comes from the database. `expectedUnitPrice` is optional: when the client
 * sends the price it displayed, a mismatch is rejected with `price_changed` so the UI can
 * refresh instead of silently charging a different amount. It is never used as the price.
 */

export type LineInput = {
  productId: number;
  sizeId?: number | null;
  optionIds?: number[];
  qty: number;
  note?: string | null;
  expectedUnitPrice?: number;
};

export type PricedLine = {
  productId: number;
  nameAr: string;
  nameEn: string;
  size: SizeSnapshot | null;
  options: OptionSnapshot[];
  qty: number;
  /** After any offer. */
  unitPrice: number;
  total: number;
  note: string | null;
  /** Percent off from a product offer (null when none). */
  offerPercent: number | null;
};

/** The shape pricing needs; built from the DB by loadPricingProducts(). */
export type PricingProduct = {
  id: number;
  nameAr: string;
  nameEn: string;
  price: number;
  active: boolean;
  categoryActive: boolean;
  offBranchIds: number[];
  /** Its offers (src/lib/offers.ts); the biggest one on now applies. */
  offers?: OfferRule[];
  sizes: { id: number; nameAr: string; nameEn: string; price: number }[];
  groups: {
    id: number;
    nameAr: string;
    nameEn: string;
    required: boolean;
    min: number;
    max: number;
    options: { id: number; nameAr: string; nameEn: string; price: number }[];
  }[];
};

export const MAX_QTY = 99;
export const MAX_NOTE_LENGTH = 200;

export class PricingError extends AppError {
  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(code, 422, message, details);
    this.name = "PricingError";
  }
}

/** Pure validation + pricing of one line. Throws PricingError. */
export function computeLine(product: PricingProduct | undefined, input: LineInput, branchId: number, now: AmmanNow = ammanNow()): PricedLine {
  const ref = { productId: input.productId };
  if (!product) throw new PricingError("product_not_found", "Product not found", ref);
  if (!product.active || !product.categoryActive || product.offBranchIds.includes(branchId)) {
    throw new PricingError("product_unavailable", "Product is not available at this branch", ref);
  }
  if (!Number.isInteger(input.qty) || input.qty < 1 || input.qty > MAX_QTY) {
    throw new PricingError("invalid_qty", `Quantity must be 1-${MAX_QTY}`, ref);
  }
  const note = input.note?.trim() || null;
  if (note && note.length > MAX_NOTE_LENGTH) {
    throw new PricingError("note_too_long", `Note is longer than ${MAX_NOTE_LENGTH} characters`, ref);
  }

  // Size
  let size: SizeSnapshot | null = null;
  if (product.sizes.length > 0) {
    if (input.sizeId == null) throw new PricingError("size_required", "Choose a size", ref);
    const found = product.sizes.find((z) => z.id === input.sizeId);
    if (!found) throw new PricingError("invalid_size", "Size does not belong to this product", { ...ref, sizeId: input.sizeId });
    size = { id: found.id, nameAr: found.nameAr, nameEn: found.nameEn, price: found.price };
  } else if (input.sizeId != null) {
    throw new PricingError("invalid_size", "This product has no sizes", { ...ref, sizeId: input.sizeId });
  }

  // Options
  const optionIds = input.optionIds ?? [];
  if (new Set(optionIds).size !== optionIds.length) {
    throw new PricingError("duplicate_option", "The same option was sent twice", ref);
  }
  const optionIndex = new Map<number, { group: PricingProduct["groups"][number]; option: PricingProduct["groups"][number]["options"][number] }>();
  for (const group of product.groups) for (const option of group.options) optionIndex.set(option.id, { group, option });

  const chosenByGroup = new Map<number, OptionSnapshot[]>();
  for (const id of optionIds) {
    const hit = optionIndex.get(id);
    if (!hit) throw new PricingError("invalid_option", "Option does not belong to this product", { ...ref, optionId: id });
    const list = chosenByGroup.get(hit.group.id) ?? [];
    list.push({
      id: hit.option.id,
      groupId: hit.group.id,
      groupNameAr: hit.group.nameAr,
      groupNameEn: hit.group.nameEn,
      nameAr: hit.option.nameAr,
      nameEn: hit.option.nameEn,
      price: hit.option.price,
    });
    chosenByGroup.set(hit.group.id, list);
  }

  const snapshot: OptionSnapshot[] = [];
  for (const group of product.groups) {
    const chosen = chosenByGroup.get(group.id) ?? [];
    const min = group.required ? Math.max(group.min, 1) : group.min;
    const max = Math.max(group.max, 1);
    const details = { ...ref, groupId: group.id, min, max, chosen: chosen.length };
    if (chosen.length < min) throw new PricingError("too_few_options", `Choose at least ${min} in "${group.nameEn}"`, details);
    if (chosen.length > max) throw new PricingError("too_many_options", `Choose at most ${max} in "${group.nameEn}"`, details);
    snapshot.push(...chosen); // keeps group order (the product's display order)
  }

  const listPrice = (size ? size.price : product.price) + snapshot.reduce((sum, o) => sum + o.price, 0);
  const percent = offerPercent(product.offers, branchId, now);
  const unitPrice = withOffer(listPrice, percent);
  if (input.expectedUnitPrice !== undefined && input.expectedUnitPrice !== unitPrice) {
    throw new PricingError("price_changed", "The price has changed", { ...ref, expected: input.expectedUnitPrice, actual: unitPrice });
  }

  return {
    productId: product.id,
    nameAr: product.nameAr,
    nameEn: product.nameEn,
    size,
    options: snapshot,
    qty: input.qty,
    unitPrice,
    total: unitPrice * input.qty,
    note,
    offerPercent: percent || null,
  };
}

/** Loads fresh (uncached) pricing data for the given products. */
export async function loadPricingProducts(ids: number[], tx: DbOrTx = db): Promise<Map<number, PricingProduct>> {
  const unique = [...new Set(ids)].filter((id) => Number.isInteger(id));
  if (unique.length === 0) return new Map();
  const rows = await tx.query.products.findMany({
    where: inArray(products.id, unique),
    with: {
      category: { columns: { active: true } },
      branchOff: { columns: { branchId: true } },
      sizes: { orderBy: (z, { asc }) => [asc(z.sort), asc(z.id)] },
      optionGroups: {
        orderBy: (g, { asc }) => [asc(g.sort), asc(g.id)],
        with: { options: { orderBy: (o, { asc }) => [asc(o.sort), asc(o.id)] } },
      },
    },
  });
  const offers = await loadOffers(unique, tx);
  return new Map(
    rows.map((p) => [
      p.id,
      {
        id: p.id,
        nameAr: p.nameAr,
        nameEn: p.nameEn,
        price: p.price,
        active: p.active,
        categoryActive: p.category.active,
        offBranchIds: p.branchOff.map((b) => b.branchId),
        offers: offers.get(p.id) ?? [],
        sizes: p.sizes.map((z) => ({ id: z.id, nameAr: z.nameAr, nameEn: z.nameEn, price: z.price })),
        groups: p.optionGroups.map((g) => ({
          id: g.id,
          nameAr: g.nameAr,
          nameEn: g.nameEn,
          required: g.required,
          min: g.min,
          max: g.max,
          options: g.options.map((o) => ({ id: o.id, nameAr: o.nameAr, nameEn: o.nameEn, price: o.price })),
        })),
      } satisfies PricingProduct,
    ]),
  );
}

/** Active offers of these products (null ids = every product), grouped by product. */
export async function loadOffers(productIds: number[] | null, tx: DbOrTx = db): Promise<Map<number, OfferRule[]>> {
  const where = productIds ? and(eq(productOffers.active, true), inArray(productOffers.productId, productIds.length ? productIds : [-1])) : eq(productOffers.active, true);
  const rows = await tx.select().from(productOffers).where(where);
  const out = new Map<number, OfferRule[]>();
  for (const r of rows) {
    const rule: OfferRule = { id: r.id, productId: r.productId, percent: r.percent, branchIds: r.branchIds, startsOn: r.startsOn, endsOn: r.endsOn, days: r.days, fromMinute: r.fromMinute, toMinute: r.toMinute, active: r.active };
    out.set(r.productId, [...(out.get(r.productId) ?? []), rule]);
  }
  return out;
}

/** Validates and prices one line against the database. */
export async function priceLine(input: LineInput, ctx: { branchId: number; tx?: DbOrTx }): Promise<PricedLine> {
  const map = await loadPricingProducts([input.productId], ctx.tx);
  return computeLine(map.get(input.productId), input, ctx.branchId);
}

/** Validates and prices many lines with one query. Errors carry `details.line` (0-based). */
export async function priceLines(inputs: LineInput[], ctx: { branchId: number; tx?: DbOrTx }): Promise<PricedLine[]> {
  if (inputs.length === 0) throw new PricingError("empty_order", "No items");
  if (inputs.length > 100) throw new PricingError("too_many_lines", "Too many lines in one request");
  const map = await loadPricingProducts(inputs.map((i) => i.productId), ctx.tx);
  return inputs.map((input, line) => {
    try {
      return computeLine(map.get(input.productId), input, ctx.branchId);
    } catch (err) {
      if (err instanceof PricingError) throw new PricingError(err.code, err.message, { ...err.details, line });
      throw err;
    }
  });
}
