/**
 * Re-runnable seed: truncates every table and loads CafeFlow's real menu, branches,
 * tables, staff and settings.
 *   npm run db:seed
 *
 * Sources (copied into the repo so the seed is self-contained):
 *   src/db/seed-data/menu-feed.json    CafeFlow's official feed (309 items, prices in JOD incl. 8% tax)
 *   src/db/seed-data/menu-layout.json  display grouping/order + featured list (from the earlier import map)
 *   public/uploads/menu/*              product photos
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { sql } from "drizzle-orm";
import { createDb, type Db } from "./index";
import * as s from "./schema";
import { KITCHEN_STAFF, seedInventory, type InventorySeedResult } from "./seed-inventory";

type FeedChoice = { id: string; name_ar: string; name_en: string; price_delta: number };
type FeedGroup = {
  id: string;
  name_ar: string;
  name_en: string;
  required: boolean;
  multi: boolean;
  default_choice_id: string | null;
  choices: FeedChoice[];
};
type FeedSize = { id: string; name_ar: string; name_en: string; price: number; orig_price?: number };
type FeedItem = {
  id: string;
  name_ar: string;
  name_en: string;
  desc_ar: string | null;
  desc_en: string | null;
  category_id: string;
  price: number;
  orig_price?: number;
  sizes: FeedSize[];
  option_group_ids: string[];
  tags: string[];
  branches: string[];
  available: boolean;
};
type Feed = {
  branches: { slug: string; name_ar: string; name_en: string }[];
  option_groups: FeedGroup[];
  items: FeedItem[];
};
type Layout = {
  categories: { key: string; nameAr: string; nameEn: string; sections: string[] }[];
  products: { ref: string; category: string }[];
  featured: string[];
};

export const SEED_STAFF = {
  owner: { name: "المالك", email: "owner@cafeflow.local", password: "demo-owner-2026" },
  waiter: { name: "ويتر 1", pin: "1357" },
  cashier: { name: "كاشير 1", pin: "2468" },
  manager: { name: "مدير", pin: "8642" },
  kitchen: KITCHEN_STAFF,
} as const;

export const DEFAULT_BRANCH_SLUG = "midtown";
const NO_PIZZA_BRANCHES = ["downtown", "westside", "plaza"];

/** Arabic names that the feed left in English. */
const NAME_AR_FIXES: Record<string, string> = {
  Lettuce: "خس",
  "No vegetables": "بدون خضار",
  "Extra Avocado": "إضافة أفوكادو",
  "Extra Cheddar Cheese": "إضافة جبنة شيدر",
  "Extra Green Olive": "إضافة زيتون أخضر",
  "Extra Guacamole": "إضافة جواكامولي",
  "Extra Sundried Tomato": "إضافة طماطم مجففة",
};
const arabicFix = (nameEn: string): string | undefined => {
  if (NAME_AR_FIXES[nameEn]) return NAME_AR_FIXES[nameEn];
  const preOrder = /^(.+) \(pre-order\)$/.exec(nameEn);
  return preOrder ? `${preOrder[1]} (تواصي)` : undefined;
};

const toFils = (jod: number) => Math.round(jod * 1000);
const slugify = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
const hasArabic = (text: string) => /[؀-ۿ]/.test(text);
const token = () => randomBytes(12).toString("base64url");

function readJson<T>(rel: string): T {
  return JSON.parse(fs.readFileSync(path.join(process.cwd(), rel), "utf8")) as T;
}

async function insertChunked<T extends Record<string, unknown>, R>(
  rows: T[],
  insert: (chunk: T[]) => Promise<R[]>,
  size = 500,
): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < rows.length; i += size) out.push(...(await insert(rows.slice(i, i + size))));
  return out;
}

export type SeedResult = { notes: string[]; tableTokens: { label: string; token: string }[]; inventory: InventorySeedResult };

export async function seed(db: Db, opts: { log?: (msg: string) => void } = {}): Promise<SeedResult> {
  const log = opts.log ?? (() => {});
  const notes: string[] = [];
  const feed = readJson<Feed>("src/db/seed-data/menu-feed.json");
  const layout = readJson<Layout>("src/db/seed-data/menu-layout.json");
  const photosDir = path.join(process.cwd(), "public/uploads/menu");
  const photos = new Set(fs.existsSync(photosDir) ? fs.readdirSync(photosDir) : []);

  const itemsById = new Map(feed.items.map((i) => [i.id, i]));
  const groupsById = new Map(feed.option_groups.map((g) => [g.id, g]));

  await db.execute(sql`
    TRUNCATE TABLE stock_movements, stock_batches, sale_deductions, product_stock_out, stock_count_lines, stock_counts,
      stock_transfer_lines, stock_transfers, stock_receipt_lines, stock_receipts, production_runs, temp_alerts, temp_logs,
      recipe_lines, option_effects, prep_recipe_lines, prep_recipes, stock_item_sites, supplier_items, suppliers,
      stock_items, storage_locations,
      refunds, payments, order_items, orders, waiter_calls, shifts,
      options, option_groups, product_sizes, product_branch_off, products, categories,
      tables, staff, settings, branches
    RESTART IDENTITY CASCADE`);
  log("Truncated all tables.");

  // Branches
  const branchRows = await db
    .insert(s.branches)
    .values(feed.branches.map((b, i) => ({ slug: b.slug, nameAr: b.name_ar, nameEn: b.name_en, sort: i })))
    .returning();
  const branchIdBySlug = new Map(branchRows.map((b) => [b.slug, b.id]));
  const defaultBranchId = branchIdBySlug.get(DEFAULT_BRANCH_SLUG);
  if (!defaultBranchId) throw new Error("midtown branch missing from feed");

  // Categories (display grouping and order as on CafeFlow's page)
  const catRows = await db
    .insert(s.categories)
    .values(
      layout.categories.map((c, i) => ({
        nameAr: c.nameAr,
        nameEn: c.nameEn,
        sort: i,
        sourceRef: c.sections.join("+"),
      })),
    )
    .returning();
  const catIdByKey = new Map(layout.categories.map((c, i) => [c.key, catRows[i].id]));

  // Products
  const featured = new Set(layout.featured);
  const sortInCategory = new Map<string, number>();
  const productValues: (typeof s.products.$inferInsert)[] = [];
  const productRefs: FeedItem[] = [];
  for (const entry of layout.products) {
    const item = itemsById.get(entry.ref);
    if (!item) {
      notes.push(`Layout references ${entry.ref}, which is not in the feed (skipped).`);
      continue;
    }
    const categoryId = catIdByKey.get(entry.category);
    if (!categoryId) throw new Error(`Unknown layout category ${entry.category}`);
    const sort = sortInCategory.get(entry.category) ?? 0;
    sortInCategory.set(entry.category, sort + 1);

    const sizePrices = item.sizes.map((z) => toFils(z.price));
    const price = sizePrices.length ? Math.min(...sizePrices) : toFils(item.price);
    if (sizePrices.length && toFils(item.price) !== price) {
      notes.push(
        `${item.id} ${item.name_en}: feed price ${item.price} differs from its size price ${price / 1000}; used the size price.`,
      );
    }
    const slug = slugify(item.name_en);
    const photo = [".webp", ".jpg", ".png"].map((ext) => slug + ext).find((f) => photos.has(f));
    productValues.push({
      categoryId,
      nameAr: item.name_ar,
      nameEn: item.name_en,
      descAr: item.desc_ar || null,
      descEn: item.desc_en || null,
      price,
      image: photo ? `/uploads/menu/${photo}` : null,
      tags: item.tags,
      featured: featured.has(item.id),
      active: item.available,
      sort,
      sourceRef: item.id,
    });
    productRefs.push(item);
  }
  const productRows = await insertChunked(productValues, (chunk) =>
    db.insert(s.products).values(chunk).returning({ id: s.products.id, sourceRef: s.products.sourceRef }),
  );
  const productIdByRef = new Map(productRows.map((p) => [p.sourceRef!, p.id]));

  // Sizes. A lone "Regular" size is just the base price, so it gets no size row.
  const sizeValues: (typeof s.productSizes.$inferInsert)[] = [];
  for (const item of productRefs) {
    const productId = productIdByRef.get(item.id)!;
    const lonelyRegular = item.sizes.length === 1 && item.sizes[0].id === "regular";
    if (lonelyRegular || item.sizes.length === 0) continue;
    const cheapest = Math.min(...item.sizes.map((z) => z.price));
    let defaultSet = false;
    item.sizes.forEach((z, i) => {
      const isDefault = !defaultSet && z.price === cheapest;
      if (isDefault) defaultSet = true;
      sizeValues.push({
        productId,
        nameAr: z.name_ar,
        nameEn: z.name_en,
        price: toFils(z.price),
        sort: i,
        isDefault,
      });
    });
  }
  await insertChunked(sizeValues, (chunk) => db.insert(s.productSizes).values(chunk).returning({ id: s.productSizes.id }));

  // Option groups + options (copied per product; the schema owns groups per product).
  const groupValues: (typeof s.optionGroups.$inferInsert)[] = [];
  const groupChoices: { choices: FeedChoice[]; defaultId: string | null }[] = [];
  const fixedGroups = new Set<string>();
  for (const item of productRefs) {
    const productId = productIdByRef.get(item.id)!;
    item.option_group_ids.forEach((gid, sort) => {
      const g = groupsById.get(gid);
      if (!g) {
        notes.push(`${item.id}: option group ${gid} not found in the feed (skipped).`);
        return;
      }
      let choices = g.choices;
      let required = g.required;
      let defaultId = g.default_choice_id;
      // A "none" choice inside a multi-select group is the same as selecting nothing.
      if (g.multi && choices.some((c) => c.id.endsWith("_none"))) {
        choices = choices.filter((c) => !c.id.endsWith("_none"));
        if (defaultId?.endsWith("_none")) defaultId = null;
        required = false;
        if (!fixedGroups.has(gid)) {
          fixedGroups.add(gid);
          notes.push(
            `Group ${gid} "${g.name_en}" was required multi-select with a "none" default; imported as optional (min 0) without the "none" choice.`,
          );
        }
      }
      groupValues.push({
        productId,
        nameAr: g.name_ar,
        nameEn: g.name_en,
        required,
        min: required ? 1 : 0,
        max: g.multi ? choices.length : 1,
        sort,
        sourceRef: gid,
      });
      groupChoices.push({ choices, defaultId });
    });
  }
  const groupRows = await insertChunked(groupValues, (chunk) =>
    db.insert(s.optionGroups).values(chunk).returning({ id: s.optionGroups.id }),
  );
  const optionValues: (typeof s.options.$inferInsert)[] = [];
  const fixedNames = new Set<string>();
  groupRows.forEach((row, i) => {
    const { choices, defaultId } = groupChoices[i];
    choices.forEach((c, sort) => {
      let nameAr = c.name_ar;
      if (!hasArabic(nameAr)) {
        const fix = arabicFix(c.name_en);
        if (fix) nameAr = fix;
        if (!fixedNames.has(c.name_en)) {
          fixedNames.add(c.name_en);
          notes.push(
            fix
              ? `Option "${c.name_en}" had no Arabic name; set to "${fix}".`
              : `Option "${c.name_en}" has no Arabic name in the feed (kept as is).`,
          );
        }
      }
      optionValues.push({
        groupId: row.id,
        nameAr,
        nameEn: c.name_en,
        price: toFils(c.price_delta),
        sort,
        isDefault: c.id === defaultId,
        sourceRef: c.id,
      });
    });
  });
  await insertChunked(optionValues, (chunk) => db.insert(s.options).values(chunk).returning({ id: s.options.id }), 1000);

  // Branch availability: the feed lists the branches each item is sold at.
  const offValues: (typeof s.productBranchOff.$inferInsert)[] = [];
  for (const item of productRefs) {
    const productId = productIdByRef.get(item.id)!;
    for (const [slug, branchId] of branchIdBySlug) {
      if (!item.branches.includes(slug)) offValues.push({ productId, branchId });
    }
  }
  if (offValues.length) await db.insert(s.productBranchOff).values(offValues);
  const offSlugs = new Set(
    feed.items.flatMap((i) => feed.branches.map((b) => b.slug).filter((b) => !i.branches.includes(b))),
  );
  const unexpected = [...offSlugs].filter((b) => !NO_PIZZA_BRANCHES.includes(b));
  if (unexpected.length) notes.push(`Branch exclusions also found for: ${unexpected.join(", ")}.`);

  // Tables for midtown
  const tableValues = Array.from({ length: 15 }, (_, i) => ({
    branchId: defaultBranchId,
    label: String(i + 1),
    token: token(),
    sort: i,
  }));
  const tableRows = await db.insert(s.tables).values(tableValues).returning();

  // Staff
  const [ownerHash, waiterPin, cashierPin, managerPin] = await Promise.all([
    bcrypt.hash(SEED_STAFF.owner.password, 10),
    bcrypt.hash(SEED_STAFF.waiter.pin, 10),
    bcrypt.hash(SEED_STAFF.cashier.pin, 10),
    bcrypt.hash(SEED_STAFF.manager.pin, 10),
  ]);
  await db.insert(s.staff).values([
    { name: SEED_STAFF.owner.name, role: "owner", email: SEED_STAFF.owner.email, passwordHash: ownerHash },
    { name: SEED_STAFF.waiter.name, role: "waiter", pinHash: waiterPin, branchId: defaultBranchId },
    { name: SEED_STAFF.cashier.name, role: "cashier", pinHash: cashierPin, branchId: defaultBranchId },
    { name: SEED_STAFF.manager.name, role: "manager", pinHash: managerPin },
  ]);

  // Settings
  await db.insert(s.settings).values([
    { key: "tax_rate", value: 8 },
    { key: "tax_inclusive", value: true },
    { key: "currency", value: "JOD" },
    { key: "default_branch", value: DEFAULT_BRANCH_SLUG },
    { key: "whatsapp", value: "0790000000" },
    {
      key: "receipt_header",
      value: { ar: "CafeFlow\nكافيه فلو", en: "CafeFlow" },
    },
    {
      key: "receipt_footer",
      value: { ar: "شكرًا لزيارتكم، الأسعار شاملة الضريبة", en: "Thank you! Prices include 8% sales tax." },
    },
    {
      key: "featured_section",
      value: { nameAr: "خيرات الخريف", nameEn: "Autumn Menu" },
    },
  ]);

  // Inventory: central bakery, locations, stock items, recipes, opening stock, logs.
  const inventory = await seedInventory(db, { defaultBranchId, log });

  return { notes, tableTokens: tableRows.map((t) => ({ label: t.label, token: t.token })), inventory };
}

async function verify(db: Db) {
  const q = async (text: string) => {
    const r = await db.execute(sql.raw(text));
    return Number((r.rows[0] as { n: string }).n);
  };
  const counts = {
    branches: await q("select count(*) n from branches where kind = 'store'"),
    kitchens: await q("select count(*) n from branches where kind = 'kitchen'"),
    categories: await q("select count(*) n from categories"),
    products: await q("select count(*) n from products"),
    productsWithPhoto: await q("select count(*) n from products where image is not null"),
    featured: await q("select count(*) n from products where featured"),
    productSizes: await q("select count(*) n from product_sizes"),
    productsWithSizes: await q("select count(distinct product_id) n from product_sizes"),
    optionGroups: await q("select count(*) n from option_groups"),
    options: await q("select count(*) n from options"),
    productBranchOff: await q("select count(*) n from product_branch_off"),
    productsOffSomewhere: await q("select count(distinct product_id) n from product_branch_off"),
    tables: await q("select count(*) n from tables"),
    staff: await q("select count(*) n from staff"),
    settings: await q("select count(*) n from settings"),
    tagged: await q("select count(*) n from products where cardinality(tags) > 0"),
    stockItems: await q("select count(*) n from stock_items"),
    locations: await q("select count(*) n from storage_locations"),
    productsWithRecipe: await q("select count(distinct product_id) n from recipe_lines"),
    optionEffects: await q("select count(*) n from option_effects"),
    stockBatches: await q("select count(*) n from stock_batches"),
    autoHidden: await q("select count(*) n from product_stock_out"),
    openTempAlerts: await q("select count(*) n from temp_alerts where status = 'open'"),
    pendingTransfers: await q("select count(*) n from stock_transfers where status = 'sent'"),
    pendingCounts: await q("select count(*) n from stock_counts where status = 'submitted'"),
  };
  const expected: Partial<Record<keyof typeof counts, number>> = {
    branches: 8,
    categories: 28,
    products: 309,
    productsWithPhoto: 300,
    featured: 15,
    productBranchOff: 69,
    productsOffSomewhere: 23,
    tables: 15,
    staff: 6,
    kitchens: 1,
    openTempAlerts: 1,
    pendingTransfers: 1,
    pendingCounts: 1,
  };
  let ok = true;
  for (const [key, value] of Object.entries(counts)) {
    const want = expected[key as keyof typeof counts];
    const mark = want === undefined ? " " : want === value ? "✓" : "✗";
    if (want !== undefined && want !== value) ok = false;
    console.log(`  ${mark} ${key.padEnd(22)} ${value}${want !== undefined && want !== value ? ` (expected ${want})` : ""}`);
  }
  return ok;
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const { db, pool } = createDb(url);
  try {
    const started = Date.now();
    const { notes, tableTokens, inventory } = await seed(db, { log: console.log });
    console.log(`Seeded in ${Date.now() - started} ms.\nCounts:`);
    const ok = await verify(db);
    if (notes.length) {
      console.log("Notes (feed data that did not map 1:1):");
      for (const n of notes) console.log("  - " + n);
    }
    console.log(`Products deliberately without a recipe (${inventory.noRecipe.length}):`);
    for (const r of inventory.noRecipe) console.log(`  - ${r.ref} ${r.nameEn}: ${r.reason}`);
    console.log(`Bakery items with a production recipe: ${inventory.counts.bakeryWithRecipe} of ${inventory.counts.bakeryGoods}; without (${inventory.bakeryNoRecipe.length}):`);
    for (const r of inventory.bakeryNoRecipe) console.log(`  - ${r.code} ${r.nameEn}: ${r.reason}`);
    console.log("Table QR links (midtown):");
    for (const t of tableTokens.slice(0, 3)) console.log(`  table ${t.label}: /t/${t.token}`);
    console.log(`  ... ${tableTokens.length} tables total (see admin or the tables table).`);
    if (!ok) {
      console.error("Seed verification FAILED.");
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

const isCli = process.argv[1] && /seed\.ts$/.test(process.argv[1]);
if (isCli) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
