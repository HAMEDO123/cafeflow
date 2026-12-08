import "server-only";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { recheckAllStores } from "./stock-admin";
import { z } from "zod";
import { db, type Tx } from "@/db";
import { branches, categories, optionGroups, options, productBranchOff, products, productSizes } from "@/db/schema";
import { conflict, invalid, notFound } from "./errors";
import { invalidateMenu } from "./menu";

/**
 * Admin menu editor: categories, products, sizes, option groups, options, photos and
 * per-branch availability. Owner only (checked by the route handlers). Every mutation calls
 * invalidateMenu(), which rebuilds the cached menu and emits menu.updated so open menus refresh.
 */

export const PRODUCT_TAGS = ["seasonal", "keto", "gluten_free", "sugar_free", "new"] as const;
export type ProductTag = (typeof PRODUCT_TAGS)[number];

const id = z.number().int().positive();
const fils = z.number().int().min(0).max(10_000_000);
const name = z.string().trim().min(1).max(120);
const desc = z
  .string()
  .trim()
  .max(1000)
  .nullable()
  .optional()
  .transform((v) => v || null);

// --- categories -------------------------------------------------------------------

export const categoryInputSchema = z.object({ nameAr: name, nameEn: name, active: z.boolean().optional() });
export const categoryPatchSchema = z.object({ nameAr: name.optional(), nameEn: name.optional(), active: z.boolean().optional() });
export const reorderSchema = z.object({ ids: z.array(id).min(1).max(500) });

export async function createCategory(input: z.infer<typeof categoryInputSchema>) {
  const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${categories.sort}), -1)::int` }).from(categories);
  const [row] = await db
    .insert(categories)
    .values({ nameAr: input.nameAr, nameEn: input.nameEn, active: input.active ?? true, sort: max + 1 })
    .returning();
  invalidateMenu();
  return row;
}

export async function updateCategory(categoryId: number, patch: z.infer<typeof categoryPatchSchema>) {
  const [row] = await db.update(categories).set(patch).where(eq(categories.id, categoryId)).returning();
  if (!row) throw notFound("category", { categoryId });
  invalidateMenu();
  return row;
}

export async function deleteCategory(categoryId: number) {
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(products).where(eq(products.categoryId, categoryId));
  if (count > 0) throw conflict("category_not_empty", "Move or delete the products first", { count });
  const res = await db.delete(categories).where(eq(categories.id, categoryId)).returning({ id: categories.id });
  if (!res.length) throw notFound("category", { categoryId });
  invalidateMenu();
}

/** Sets sort = position for the given category ids. */
export async function reorderCategories(ids: number[]) {
  await db.transaction(async (tx) => {
    for (const [sort, categoryId] of ids.entries()) await tx.update(categories).set({ sort }).where(eq(categories.id, categoryId));
  });
  invalidateMenu();
}

/** Sets sort = position for products of one category. */
export async function reorderProducts(categoryId: number, ids: number[]) {
  await db.transaction(async (tx) => {
    for (const [sort, productId] of ids.entries()) {
      await tx.update(products).set({ sort }).where(and(eq(products.id, productId), eq(products.categoryId, categoryId)));
    }
  });
  invalidateMenu();
}

// --- products ---------------------------------------------------------------------

const sizeSchema = z.object({ id: id.optional(), nameAr: name, nameEn: name, price: fils, isDefault: z.boolean().default(false) });
const optionSchema = z.object({ id: id.optional(), nameAr: name, nameEn: name, price: fils.default(0), isDefault: z.boolean().default(false) });
const groupSchema = z
  .object({
    id: id.optional(),
    nameAr: name,
    nameEn: name,
    required: z.boolean().default(false),
    min: z.number().int().min(0).max(50).default(0),
    max: z.number().int().min(1).max(50).default(1),
    options: z.array(optionSchema).min(1).max(80),
  })
  .refine((g) => g.min <= g.max, { message: "min must be <= max", path: ["min"] });

export const productInputSchema = z.object({
  categoryId: id,
  nameAr: name,
  nameEn: name,
  descAr: desc,
  descEn: desc,
  price: fils,
  image: z
    .string()
    .regex(/^\/uploads\/[\w./-]+$/, "image must be an /uploads/ path")
    .max(300)
    .nullable()
    .optional()
    .transform((v) => v || null),
  tags: z.array(z.enum(PRODUCT_TAGS)).max(PRODUCT_TAGS.length).default([]),
  featured: z.boolean().default(false),
  active: z.boolean().default(true),
  sizes: z.array(sizeSchema).max(12).default([]),
  optionGroups: z.array(groupSchema).max(20).default([]),
  /** Branches where the product is NOT sold. */
  offBranchIds: z.array(id).max(100).default([]),
});
export type ProductInput = z.infer<typeof productInputSchema>;

export type AdminProduct = {
  id: number;
  categoryId: number;
  nameAr: string;
  nameEn: string;
  descAr: string | null;
  descEn: string | null;
  price: number;
  image: string | null;
  tags: string[];
  featured: boolean;
  active: boolean;
  sort: number;
  sizes: { id: number; nameAr: string; nameEn: string; price: number; isDefault: boolean }[];
  optionGroups: {
    id: number;
    nameAr: string;
    nameEn: string;
    required: boolean;
    min: number;
    max: number;
    options: { id: number; nameAr: string; nameEn: string; price: number; isDefault: boolean }[];
  }[];
  offBranchIds: number[];
};

export async function getAdminProduct(productId: number): Promise<AdminProduct> {
  const p = await db.query.products.findFirst({
    where: eq(products.id, productId),
    with: {
      branchOff: { columns: { branchId: true } },
      sizes: { orderBy: (z, { asc }) => [asc(z.sort), asc(z.id)] },
      optionGroups: {
        orderBy: (og, { asc }) => [asc(og.sort), asc(og.id)],
        with: { options: { orderBy: (o, { asc }) => [asc(o.sort), asc(o.id)] } },
      },
    },
  });
  if (!p) throw notFound("product", { productId });
  return {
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
    active: p.active,
    sort: p.sort,
    sizes: p.sizes.map((s) => ({ id: s.id, nameAr: s.nameAr, nameEn: s.nameEn, price: s.price, isDefault: s.isDefault })),
    optionGroups: p.optionGroups.map((g) => ({
      id: g.id,
      nameAr: g.nameAr,
      nameEn: g.nameEn,
      required: g.required,
      min: g.min,
      max: g.max,
      options: g.options.map((o) => ({ id: o.id, nameAr: o.nameAr, nameEn: o.nameEn, price: o.price, isDefault: o.isDefault })),
    })),
    offBranchIds: p.branchOff.map((b) => b.branchId),
  };
}

/** Normalizes the input: one default size, price = lowest size price, sane min/max, single defaults. */
export function normalizeProductInput(input: ProductInput): ProductInput {
  const sizes = input.sizes.map((s) => ({ ...s }));
  if (sizes.length) {
    const defaults = sizes.filter((s) => s.isDefault);
    sizes.forEach((s) => (s.isDefault = false));
    (defaults[0] ?? sizes[0]).isDefault = true;
  }
  const price = sizes.length ? Math.min(...sizes.map((s) => s.price)) : input.price;
  const optionGroups = input.optionGroups.map((g) => {
    const max = Math.min(Math.max(g.max, 1), g.options.length);
    let min = g.required ? Math.max(g.min, 1) : g.min;
    min = Math.min(min, max);
    const opts = g.options.map((o) => ({ ...o }));
    // Never more defaults than the group allows.
    let allowed = max;
    for (const o of opts) {
      if (o.isDefault && allowed > 0) allowed--;
      else o.isDefault = false;
    }
    return { ...g, min, max, options: opts };
  });
  return { ...input, price, sizes, optionGroups, tags: [...new Set(input.tags)], offBranchIds: [...new Set(input.offBranchIds)] };
}

async function assertCategory(tx: Tx, categoryId: number) {
  const [c] = await tx.select({ id: categories.id }).from(categories).where(eq(categories.id, categoryId));
  if (!c) throw invalid("category_not_found", "Category not found", { categoryId });
}

/**
 * Create (productId null) or update a product with its sizes, option groups, options and
 * branch availability in one transaction. Rows with an id are updated, rows without one are
 * inserted, and existing rows missing from the input are deleted (ids stay stable so carts that
 * customers already hold keep working).
 */
export async function saveProduct(productId: number | null, raw: ProductInput): Promise<AdminProduct> {
  const out = await writeProduct(productId, raw);
  await recheckAllStores(); // sizes, branches or "active" may have changed what can be sold
  return out;
}

async function writeProduct(productId: number | null, raw: ProductInput): Promise<AdminProduct> {
  const input = normalizeProductInput(raw);
  const savedId = await db.transaction(async (tx) => {
    await assertCategory(tx, input.categoryId);
    if (input.offBranchIds.length) {
      const found = await tx.select({ id: branches.id }).from(branches).where(inArray(branches.id, input.offBranchIds));
      if (found.length !== input.offBranchIds.length) throw invalid("invalid_input", "Unknown branch");
    }
    const base = {
      categoryId: input.categoryId,
      nameAr: input.nameAr,
      nameEn: input.nameEn,
      descAr: input.descAr ?? null,
      descEn: input.descEn ?? null,
      price: input.price,
      image: input.image ?? null,
      tags: input.tags,
      featured: input.featured,
      active: input.active,
      updatedAt: new Date(),
    };
    let pid: number;
    if (productId === null) {
      const [{ max }] = await tx
        .select({ max: sql<number>`coalesce(max(${products.sort}), -1)::int` })
        .from(products)
        .where(eq(products.categoryId, input.categoryId));
      const [row] = await tx
        .insert(products)
        .values({ ...base, sort: max + 1 })
        .returning({ id: products.id });
      pid = row.id;
    } else {
      const [row] = await tx.update(products).set(base).where(eq(products.id, productId)).returning({ id: products.id });
      if (!row) throw notFound("product", { productId });
      pid = row.id;
    }

    // sizes
    const keepSizes = input.sizes.filter((s) => s.id).map((s) => s.id!);
    await tx
      .delete(productSizes)
      .where(and(eq(productSizes.productId, pid), keepSizes.length ? notInArray(productSizes.id, keepSizes) : sql`true`));
    for (const [sort, s] of input.sizes.entries()) {
      const values = { nameAr: s.nameAr, nameEn: s.nameEn, price: s.price, isDefault: s.isDefault, sort };
      if (s.id) {
        const res = await tx
          .update(productSizes)
          .set(values)
          .where(and(eq(productSizes.id, s.id), eq(productSizes.productId, pid)))
          .returning({ id: productSizes.id });
        if (!res.length) throw invalid("invalid_input", "Size does not belong to this product", { sizeId: s.id });
      } else {
        await tx.insert(productSizes).values({ ...values, productId: pid });
      }
    }

    // option groups + options
    const keepGroups = input.optionGroups.filter((g) => g.id).map((g) => g.id!);
    await tx
      .delete(optionGroups)
      .where(and(eq(optionGroups.productId, pid), keepGroups.length ? notInArray(optionGroups.id, keepGroups) : sql`true`));
    for (const [gSort, g] of input.optionGroups.entries()) {
      const gValues = { nameAr: g.nameAr, nameEn: g.nameEn, required: g.required, min: g.min, max: g.max, sort: gSort };
      let gid: number;
      if (g.id) {
        const res = await tx
          .update(optionGroups)
          .set(gValues)
          .where(and(eq(optionGroups.id, g.id), eq(optionGroups.productId, pid)))
          .returning({ id: optionGroups.id });
        if (!res.length) throw invalid("invalid_input", "Option group does not belong to this product", { groupId: g.id });
        gid = g.id;
      } else {
        const [row] = await tx
          .insert(optionGroups)
          .values({ ...gValues, productId: pid })
          .returning({ id: optionGroups.id });
        gid = row.id;
      }
      const keepOpts = g.options.filter((o) => o.id).map((o) => o.id!);
      await tx.delete(options).where(and(eq(options.groupId, gid), keepOpts.length ? notInArray(options.id, keepOpts) : sql`true`));
      for (const [oSort, o] of g.options.entries()) {
        const oValues = { nameAr: o.nameAr, nameEn: o.nameEn, price: o.price, isDefault: o.isDefault, sort: oSort };
        if (o.id) {
          const res = await tx
            .update(options)
            .set(oValues)
            .where(and(eq(options.id, o.id), eq(options.groupId, gid)))
            .returning({ id: options.id });
          if (!res.length) throw invalid("invalid_input", "Option does not belong to this group", { optionId: o.id });
        } else {
          await tx.insert(options).values({ ...oValues, groupId: gid });
        }
      }
    }

    // availability per branch
    await tx.delete(productBranchOff).where(eq(productBranchOff.productId, pid));
    if (input.offBranchIds.length) {
      await tx.insert(productBranchOff).values(input.offBranchIds.map((branchId) => ({ productId: pid, branchId })));
    }
    return pid;
  });
  invalidateMenu();
  return getAdminProduct(savedId);
}

export const productPatchSchema = z.object({
  active: z.boolean().optional(),
  featured: z.boolean().optional(),
  price: fils.optional(),
});

/** Quick edits from the product list (toggle active/featured, change a price without sizes). */
export async function patchProduct(productId: number, patch: z.infer<typeof productPatchSchema>) {
  const out = await writePatch(productId, patch);
  if (patch.active) await recheckAllStores();
  return out;
}

async function writePatch(productId: number, patch: z.infer<typeof productPatchSchema>) {
  if (patch.price !== undefined) {
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(productSizes).where(eq(productSizes.productId, productId));
    if (count > 0) throw invalid("product_has_sizes", "Edit the size prices instead");
  }
  const [row] = await db
    .update(products)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(products.id, productId))
    .returning({ id: products.id });
  if (!row) throw notFound("product", { productId });
  invalidateMenu();
}

/** Deletes a product. Past order lines keep their name/price snapshots (product_id becomes null). */
export async function deleteProduct(productId: number) {
  const res = await db.delete(products).where(eq(products.id, productId)).returning({ id: products.id });
  if (!res.length) throw notFound("product", { productId });
  invalidateMenu();
}

/** Category list with product counts (for selects). */
export async function listCategoriesForAdmin() {
  return db.select({ id: categories.id, nameAr: categories.nameAr, nameEn: categories.nameEn }).from(categories).orderBy(asc(categories.sort), asc(categories.id));
}

// --- photos -------------------------------------------------------------------------

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const EXT_BY_TYPE: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

function sniffImageType(buf: Buffer): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

/**
 * Saves an uploaded menu photo into public/uploads/menu/ under a random name and returns its
 * public path. The type is checked from the file's bytes, not from the name or the browser.
 */
export async function saveMenuPhoto(file: File): Promise<{ path: string }> {
  if (file.size === 0) throw invalid("invalid_file", "Empty file");
  if (file.size > MAX_UPLOAD_BYTES) throw invalid("file_too_large", "Max 5 MB", { max: MAX_UPLOAD_BYTES });
  const buf = Buffer.from(await file.arrayBuffer());
  const type = sniffImageType(buf);
  if (!type) throw invalid("invalid_file", "Only JPEG, PNG or WebP images");
  const fileName = `${Date.now().toString(36)}-${randomBytes(6).toString("hex")}.${EXT_BY_TYPE[type]}`;
  const dir = path.join(process.cwd(), "public", "uploads", "menu");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, fileName), buf);
  return { path: `/uploads/menu/${fileName}` };
}
