/**
 * Client-side menu model: types re-exported from the server (type-only, erased at build),
 * display pricing that mirrors src/server/pricing.ts, default selections and cart line helpers.
 * The server always re-prices; `expectedUnitPrice` lets it reject a stale display price.
 */
import type { Menu, MenuCategory, MenuOptionGroup, MenuProduct } from "@/server/menu";
import type { DriveView, TableView } from "@/server/orders";
import { offerPercent, withOffer } from "@/lib/offers";

/** A table's guest, or one at the drive-thru. */
export type GuestView = TableView | DriveView;
export type { Menu, MenuCategory, MenuOptionGroup, MenuProduct, TableView };
export type TableOrder = NonNullable<TableView["order"]>;
export type TableOrderItem = TableOrder["items"][number];

export type Selection = { sizeId: number | null; optionIds: number[] };

export type CartLine = {
  id: string;
  productId: number;
  sizeId: number | null;
  optionIds: number[];
  qty: number;
  note: string;
};

export type ProductIndex = Map<number, MenuProduct>;

export function indexProducts(menu: Menu): ProductIndex {
  const map: ProductIndex = new Map();
  for (const c of menu.categories) for (const p of c.products) map.set(p.id, p);
  return map;
}

/** Bounds the server enforces for a group (required implies at least one). */
export function groupBounds(group: MenuOptionGroup): { min: number; max: number } {
  return { min: group.required ? Math.max(group.min, 1) : group.min, max: Math.max(group.max, 1) };
}

/** Default size (isDefault or first) and the default options of each group. */
export function defaultSelection(product: MenuProduct): Selection {
  const size = product.sizes.find((s) => s.isDefault) ?? product.sizes[0] ?? null;
  const optionIds: number[] = [];
  for (const group of product.optionGroups) {
    const { max } = groupBounds(group);
    const defaults = group.options.filter((o) => o.isDefault).slice(0, max);
    optionIds.push(...defaults.map((o) => o.id));
  }
  return { sizeId: size?.id ?? null, optionIds };
}

/** Index of the first group whose selection is out of bounds, or -1 when the selection is valid. */
export function invalidGroupIndex(product: MenuProduct, selection: Selection): number {
  return product.optionGroups.findIndex((group) => {
    const { min, max } = groupBounds(group);
    const chosen = group.options.filter((o) => selection.optionIds.includes(o.id)).length;
    return chosen < min || chosen > max;
  });
}

export function isSelectionValid(product: MenuProduct, selection: Selection): boolean {
  if (product.sizes.length > 0 && !product.sizes.some((s) => s.id === selection.sizeId)) return false;
  return invalidGroupIndex(product, selection) === -1;
}

/** True when the + button can add the product with its defaults, without opening the product view. */
export function canQuickAdd(product: MenuProduct): boolean {
  return isSelectionValid(product, defaultSelection(product));
}

/** Percent off this product right now (its offers are already this branch's). */
export function offerNow(product: MenuProduct): number {
  return offerPercent(product.offers, null);
}

/** Unit price in fils: size (or base) price plus option prices, after any offer. Mirrors computeLine() on the server. */
export function unitPrice(product: MenuProduct, selection: Selection): number {
  const size = product.sizes.find((s) => s.id === selection.sizeId);
  let price = size ? size.price : product.price;
  for (const group of product.optionGroups) {
    for (const o of group.options) if (selection.optionIds.includes(o.id)) price += o.price;
  }
  return withOffer(price, offerNow(product));
}

/** "وسط · حليب شوفان · شوت إضافي" for a selection (options in group order). */
export function selectionSummary(product: MenuProduct, selection: Selection, locale: "ar" | "en"): string {
  const parts: string[] = [];
  const size = product.sizes.find((s) => s.id === selection.sizeId);
  if (size && product.sizes.length > 1) parts.push(locale === "ar" ? size.nameAr : size.nameEn);
  for (const group of product.optionGroups) {
    for (const o of group.options) if (selection.optionIds.includes(o.id)) parts.push(locale === "ar" ? o.nameAr : o.nameEn);
  }
  return parts.join(" · ");
}

export const sameSelection = (a: Selection, b: Selection): boolean =>
  a.sizeId === b.sizeId && a.optionIds.length === b.optionIds.length && [...a.optionIds].sort().join() === [...b.optionIds].sort().join();

export const newLineId = (): string => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

/** Case/diacritic-insensitive match used by the search box (Arabic alef/yaa/taa marbuta folded). */
export function normalizeSearch(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[ً-ٰٟ̀-ͯ]/g, "")
    .replace(/[إأآا]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();
}

export type TrackStep = 0 | 1 | 2 | 3;

/**
 * Tracking step from the table's open order. A pending round (first order or "add more")
 * means "received"; then accepted -> preparing, ready/served -> ready.
 * "confirmed" (1) is shown briefly by the UI when a round is accepted live.
 */
export function rawStep(order: TableOrder): TrackStep {
  if (order.status === "pending" || order.rounds.some((r) => r.status === "pending")) return 0;
  if (order.status === "accepted") return 2;
  return 3;
}
