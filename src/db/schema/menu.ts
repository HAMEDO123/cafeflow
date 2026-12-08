import { sql } from "drizzle-orm";
import { boolean, date, index, integer, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { branches } from "./branches";

export const categories = pgTable("categories", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  nameAr: text().notNull(),
  nameEn: text().notNull(),
  sort: integer().notNull().default(0),
  image: text(),
  active: boolean().notNull().default(true),
  /** CafeFlow feed section id(s), e.g. "cat-18+cat-15". */
  sourceRef: text(),
});

export const products = pgTable(
  "products",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    categoryId: integer()
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    descAr: text(),
    descEn: text(),
    /** Fils, tax included. Base price, or the lowest ("from") price when the product has sizes. */
    price: integer().notNull(),
    image: text(),
    /** seasonal | keto | gluten_free | sugar_free | new */
    tags: text().array().notNull().default(sql`'{}'::text[]`),
    featured: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    sort: integer().notNull().default(0),
    /** CafeFlow feed id, e.g. "p-10345". */
    sourceRef: text().unique(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("products_category_idx").on(t.categoryId, t.sort)],
);

/** A row here means the product is NOT available at that branch. */
export const productBranchOff = pgTable(
  "product_branch_off",
  {
    productId: integer()
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    branchId: integer()
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.productId, t.branchId] })],
);

/**
 * Percent off a product (src/lib/offers.ts). Empty branch / day lists and null dates / hours mean "always";
 * the biggest offer that is on wins. Applies on the guest menu, the drive-thru and the POS.
 */
export const productOffers = pgTable(
  "product_offers",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    productId: integer()
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    percent: integer().notNull(),
    branchIds: integer().array().notNull().default(sql`'{}'::integer[]`),
    startsOn: date({ mode: "string" }),
    endsOn: date({ mode: "string" }),
    days: integer().array().notNull().default(sql`'{}'::integer[]`),
    fromMinute: integer(),
    toMinute: integer(),
    active: boolean().notNull().default(true),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("product_offers_product_idx").on(t.productId)],
);

export const productSizes = pgTable(
  "product_sizes",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    productId: integer()
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    /** Fils: the full price of the product in this size (tax included). */
    price: integer().notNull(),
    sort: integer().notNull().default(0),
    isDefault: boolean().notNull().default(false),
  },
  (t) => [index("product_sizes_product_idx").on(t.productId)],
);

export const optionGroups = pgTable(
  "option_groups",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    productId: integer()
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    required: boolean().notNull().default(false),
    min: integer().notNull().default(0),
    /** 1 = single choice (radio). */
    max: integer().notNull().default(1),
    sort: integer().notNull().default(0),
    sourceRef: text(),
  },
  (t) => [index("option_groups_product_idx").on(t.productId)],
);

export const options = pgTable(
  "options",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    groupId: integer()
      .notNull()
      .references(() => optionGroups.id, { onDelete: "cascade" }),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    /** Fils added to the unit price. */
    price: integer().notNull().default(0),
    sort: integer().notNull().default(0),
    isDefault: boolean().notNull().default(false),
    sourceRef: text(),
  },
  (t) => [index("options_group_idx").on(t.groupId)],
);

export type Category = typeof categories.$inferSelect;
export type Product = typeof products.$inferSelect;
export type ProductSize = typeof productSizes.$inferSelect;
export type OptionGroup = typeof optionGroups.$inferSelect;
export type Option = typeof options.$inferSelect;
