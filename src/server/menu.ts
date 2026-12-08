import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { branches, categories, productBranchOff, products, productStockOut, type Branch } from "@/db/schema";
import { emit } from "./bus";
import { notFound } from "./errors";
import { getSettings } from "./settings";
import { loadOffers } from "./pricing";
import type { OfferRule } from "@/lib/offers";

/**
 * Menu reads. The whole menu is loaded once into memory and rebuilt after invalidateMenu()
 * (call it from every admin menu mutation). Per-branch availability is applied on read.
 */

export type MenuOption = { id: number; nameAr: string; nameEn: string; price: number; isDefault: boolean };
export type MenuOptionGroup = {
  id: number;
  nameAr: string;
  nameEn: string;
  required: boolean;
  min: number;
  max: number;
  options: MenuOption[];
};
export type MenuSize = { id: number; nameAr: string; nameEn: string; price: number; isDefault: boolean };
export type MenuProduct = {
  id: number;
  categoryId: number;
  nameAr: string;
  nameEn: string;
  descAr: string | null;
  descEn: string | null;
  /** fils; the base price, or the lowest size price ("from") when sizes exist */
  price: number;
  image: string | null;
  tags: string[];
  featured: boolean;
  /** Its offers for this branch (src/lib/offers.ts); the screen works out which is on now. */
  offers?: OfferRule[];
  active: boolean;
  /** false when inactive, switched off at the requested branch, or auto-hidden because an ingredient is out */
  available: boolean;
  /** true when auto-hidden at the requested branch by inventory (an ingredient is out). */
  stockOut?: boolean;
  sort: number;
  sizes: MenuSize[];
  optionGroups: MenuOptionGroup[];
  offBranchIds: number[];
  /** Branches where inventory auto-hid the product (product_stock_out). */
  stockOutBranchIds?: number[];
};
export type MenuCategory = {
  id: number;
  nameAr: string;
  nameEn: string;
  image: string | null;
  active: boolean;
  sort: number;
  products: MenuProduct[];
};
export type Menu = {
  branchId: number | null;
  featuredSection: { nameAr: string; nameEn: string };
  /** Featured product ids in display order (the "Autumn Menu" section). */
  featuredIds: number[];
  categories: MenuCategory[];
};

type CacheState = { full?: MenuCategory[]; loading?: Promise<MenuCategory[]>; version?: number; };
const g = globalThis as unknown as { __cafeflowMenu?: CacheState };
const cache: CacheState = (g.__cafeflowMenu ??= {});

async function loadFullMenu(): Promise<MenuCategory[]> {
  const offers = await loadOffers(null);
  const stockOut = await db.select({ productId: productStockOut.productId, branchId: productStockOut.branchId }).from(productStockOut);
  const outBy = new Map<number, number[]>();
  for (const r of stockOut) outBy.set(r.productId, [...(outBy.get(r.productId) ?? []), r.branchId]);
  const rows = await db.query.categories.findMany({
    orderBy: [asc(categories.sort), asc(categories.id)],
    with: {
      products: {
        orderBy: (p, { asc }) => [asc(p.sort), asc(p.id)],
        with: {
          branchOff: { columns: { branchId: true } },
          sizes: { orderBy: (z, { asc }) => [asc(z.sort), asc(z.id)] },
          optionGroups: {
            orderBy: (og, { asc }) => [asc(og.sort), asc(og.id)],
            with: { options: { orderBy: (o, { asc }) => [asc(o.sort), asc(o.id)] } },
          },
        },
      },
    },
  });
  return rows.map((c) => ({
    id: c.id,
    nameAr: c.nameAr,
    nameEn: c.nameEn,
    image: c.image,
    active: c.active,
    sort: c.sort,
    products: c.products.map((p) => ({
      id: p.id,
      categoryId: p.categoryId,
      nameAr: p.nameAr,
      nameEn: p.nameEn,
      descAr: p.descAr,
      descEn: p.descEn,
      price: p.price,
      image: p.image,
      tags: p.tags,
      featured: p.featured,
      offers: offers.get(p.id) ?? [],
      active: p.active,
      available: p.active && c.active,
      sort: p.sort,
      offBranchIds: p.branchOff.map((b) => b.branchId),
      stockOutBranchIds: outBy.get(p.id) ?? [],
      sizes: p.sizes.map((z) => ({ id: z.id, nameAr: z.nameAr, nameEn: z.nameEn, price: z.price, isDefault: z.isDefault })),
      optionGroups: p.optionGroups.map((og) => ({
        id: og.id,
        nameAr: og.nameAr,
        nameEn: og.nameEn,
        required: og.required,
        min: og.min,
        max: og.max,
        options: og.options.map((o) => ({ id: o.id, nameAr: o.nameAr, nameEn: o.nameEn, price: o.price, isDefault: o.isDefault })),
      })),
    })),
  }));
}

async function fullMenu(): Promise<MenuCategory[]> {
  if (cache.full) return cache.full;
  if (cache.loading) return cache.loading;
  const version = cache.version;
  const load = loadFullMenu()
    .then((m) => {
      if (cache.version === version) cache.full = m; // changed while loading: don't keep the old one
      return m;
    })
    .finally(() => {
      if (cache.loading === load) cache.loading = undefined;
    });
  cache.loading = load;
  return load;
}

/** Drop the cached menu. Call after any change to categories/products/sizes/options/availability. */
export function invalidateMenu(branchId: number | null = null): void {
  cache.full = undefined;
  cache.loading = undefined; // a load already running may have read the old rows
  cache.version = (cache.version ?? 0) + 1;
  emit({ type: "menu.updated", branchId });
}

export type GetMenuOptions = {
  /** Apply this branch's availability. null = no branch filter (admin). */
  branchId: number | null;
  /** Keep products that are unavailable (with available=false), e.g. for POS "sold out" display. Default false. */
  includeUnavailable?: boolean;
  /** Keep inactive categories/products (admin editor). Default false. */
  includeInactive?: boolean;
};

export async function getMenu(opts: GetMenuOptions): Promise<Menu> {
  const [full, settings] = await Promise.all([fullMenu(), getSettings()]);
  const { branchId, includeUnavailable = false, includeInactive = false } = opts;
  const out: MenuCategory[] = [];
  for (const c of full) {
    if (!c.active && !includeInactive) continue;
    const productsOut: MenuProduct[] = [];
    for (const p of c.products) {
      if (!p.active && !includeInactive) continue;
      const stockOut = branchId !== null && (p.stockOutBranchIds ?? []).includes(branchId);
      const available = p.active && c.active && (branchId === null || !p.offBranchIds.includes(branchId)) && !stockOut;
      if (!available && !includeUnavailable && !includeInactive) continue;
      // only this branch's offers (all of them for the admin view)
      const offers = branchId === null ? p.offers : (p.offers ?? []).filter((o) => o.branchIds.length === 0 || o.branchIds.includes(branchId));
      productsOut.push({ ...p, offers, available, stockOut });
    }
    if (productsOut.length || includeInactive) out.push({ ...c, products: productsOut });
  }
  const featuredIds = out.flatMap((c) => c.products.filter((p) => p.featured).map((p) => p.id));
  return { branchId, featuredSection: settings.featuredSection, featuredIds, categories: out };
}

/** One product with availability for the branch. */
export async function getProduct(productId: number, branchId: number | null = null): Promise<MenuProduct> {
  const full = await fullMenu();
  for (const c of full) {
    const p = c.products.find((x) => x.id === productId);
    if (p) {
      const stockOut = branchId !== null && (p.stockOutBranchIds ?? []).includes(branchId);
      return { ...p, stockOut, available: p.active && c.active && (branchId === null || !p.offBranchIds.includes(branchId)) && !stockOut };
    }
  }
  throw notFound("product", { productId });
}

/** Turn a product on/off everywhere. */
export async function setProductActive(productId: number, active: boolean): Promise<void> {
  const res = await db.update(products).set({ active, updatedAt: new Date() }).where(eq(products.id, productId)).returning({ id: products.id });
  if (!res.length) throw notFound("product", { productId });
  invalidateMenu();
  if (active) await (await import("./stock-admin")).recheckAllStores();
}

/** Turn a product on/off at one branch (product_branch_off). */
export async function setProductBranchAvailability(productId: number, branchId: number, available: boolean): Promise<void> {
  if (available) {
    await db.delete(productBranchOff).where(and(eq(productBranchOff.productId, productId), eq(productBranchOff.branchId, branchId)));
  } else {
    await db.insert(productBranchOff).values({ productId, branchId }).onConflictDoNothing();
  }
  invalidateMenu(branchId);
  if (available) await (await import("./stock")).recomputeAvailability(branchId);
}

// Branches ------------------------------------------------------------------

/**
 * Store branches (customer menu, POS, waiter, tables, dashboards). Kitchen sites (the central
 * bakery) are left out unless `includeKitchen` (inventory screens, staff assignment).
 */
export async function listBranches(opts: { includeInactive?: boolean; includeKitchen?: boolean } = {}): Promise<Branch[]> {
  const rows = await db.select().from(branches).orderBy(asc(branches.sort), asc(branches.id));
  return rows.filter((b) => (opts.includeInactive || b.active) && (opts.includeKitchen || b.kind === "store"));
}

/** Store branch by slug or id for customer-facing reads; kitchen sites are "not found". */
export async function getStoreBranch(slugOrId: string | number): Promise<Branch> {
  const b = typeof slugOrId === "number" || /^\d+$/.test(slugOrId) ? await getBranch(Number(slugOrId)) : await getBranchBySlug(slugOrId);
  if (b.kind !== "store") throw notFound("branch", { slugOrId });
  return b;
}

export async function getBranchBySlug(slug: string): Promise<Branch> {
  const [b] = await db.select().from(branches).where(eq(branches.slug, slug));
  if (!b) throw notFound("branch", { slug });
  return b;
}

export async function getBranch(id: number): Promise<Branch> {
  const [b] = await db.select().from(branches).where(eq(branches.id, id));
  if (!b) throw notFound("branch", { id });
  return b;
}

/** The default branch (settings.default_branch, midtown). */
export async function getDefaultBranch(): Promise<Branch> {
  const { defaultBranch } = await getSettings();
  return getBranchBySlug(defaultBranch);
}
