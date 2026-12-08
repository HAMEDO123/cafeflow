import { boolean, integer, pgEnum, pgTable, text } from "drizzle-orm/pg-core";

/** `store` = a café branch; `kitchen` = the central bakery (never customer-facing, not in POS/waiter lists). */
export const siteKind = pgEnum("site_kind", ["store", "kitchen"]);

export const branches = pgTable("branches", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  slug: text().notNull().unique(),
  nameAr: text().notNull(),
  nameEn: text().notNull(),
  address: text(),
  active: boolean().notNull().default(true),
  sort: integer().notNull().default(0),
  kind: siteKind().notNull().default("store"),
  /** Inventory: hide products whose tracked ingredient is out (<= 0) at this site. */
  stockAutoHide: boolean().notNull().default(true),
  /** Drive-thru: the branch's own QR code (null = never set up), whether the branch has one, and whether it takes orders now. */
  driveToken: text().unique(),
  driveActive: boolean().notNull().default(false),
  driveOpen: boolean().notNull().default(false),
  /** Order ahead: guests order from their phone (/p/<token>) and collect at the counter. */
  pickupToken: text().unique(),
  pickupActive: boolean().notNull().default(false),
});

export type Branch = typeof branches.$inferSelect;
export type SiteKind = (typeof siteKind.enumValues)[number];
