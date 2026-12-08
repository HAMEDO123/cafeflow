import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { branches } from "./branches";
import { options, products, productSizes } from "./menu";
import { orderItems } from "./orders";
import { staff } from "./staff";

/**
 * Recipes and inventory (design/INVENTORY-SPEC.md).
 *
 * Units and precision:
 *  - Quantities are in the item's BASE unit (g | ml | pcs) as numeric(14,4), read as JS numbers.
 *    Four decimals keep a cake slice (1/12 of a cake = 0.0833 pcs) exact enough.
 *  - Cost per base unit is an integer of MILLI-FILS (1 fils = 1000 mf; 1 JOD = 1,000,000 mf),
 *    e.g. milk at 0.950 JOD/L = 950 mf per ml, beans at 18 JOD/kg = 18,000 mf per g.
 *    Money totals are rounded to whole fils only when shown or stored as fils.
 *  - Temperatures are numeric(4,1) degrees Celsius.
 */

const qty = () => numeric({ precision: 14, scale: 4, mode: "number" });
const temp = () => numeric({ precision: 4, scale: 1, mode: "number" });

export const baseUnit = pgEnum("base_unit", ["g", "ml", "pcs"]);
export const locationType = pgEnum("location_type", ["fridge", "freezer", "display", "dry", "bar"]);
export const movementType = pgEnum("movement_type", [
  "sale",
  "sale_reversal",
  "receive",
  "transfer_out",
  "transfer_in",
  "waste",
  "count_adjust",
  "production_in",
  "production_out",
  "move",
]);
/** "voided": it was made, then taken off the order (it can't go back on the shelf). */
export const wasteReason = pgEnum("waste_reason", ["expired", "damaged", "spilled", "other", "voided"]);
export const transferStatus = pgEnum("transfer_status", ["sent", "received", "cancelled"]);
export const countStatus = pgEnum("count_status", ["submitted", "approved", "rejected"]);
export const alertStatus = pgEnum("alert_status", ["open", "resolved"]);
export const effectKind = pgEnum("effect_kind", ["add", "replace"]);

/** Fridges, freezers, displays, dry stores and bars at a site (branch or the central bakery). */
export const storageLocations = pgTable(
  "storage_locations",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    branchId: integer()
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    type: locationType().notNull(),
    /** Allowed range for cold types (fridge/freezer/display). */
    tempMin: temp(),
    tempMax: temp(),
    sort: integer().notNull().default(0),
    active: boolean().notNull().default(true),
  },
  (t) => [index("storage_locations_branch_idx").on(t.branchId, t.sort)],
);

/** Ingredients, packaging and bakery finished goods. */
export const stockItems = pgTable("stock_items", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  /** Stable key used by the seed (e.g. "milk_full"). */
  code: text().unique(),
  nameAr: text().notNull(),
  nameEn: text().notNull(),
  /** coffee | dairy | syrup | tea | chocolate | produce | cheese | meat | bakery | dry | drinks | packaging | other */
  category: text().notNull().default("other"),
  baseUnit: baseUnit().notNull(),
  /** How it is bought, e.g. "كغ" = 1000 g, "كرتونة" = 24 pcs. */
  purchaseUnitAr: text().notNull(),
  purchaseUnitEn: text().notNull(),
  purchaseFactor: qty().notNull().default(1),
  /** Moving-average cost per base unit, milli-fils. Updated on receiving. */
  costMf: integer().notNull().default(0),
  shelfLifeDays: integer(),
  /** Made in-house from a prep recipe (e.g. almond syrup). */
  isPrepared: boolean().notNull().default(false),
  /** Untracked items (water, ice) never hide a product and are not deducted. */
  track: boolean().notNull().default(true),
  active: boolean().notNull().default(true),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/** Per-site settings of an item: par (minimum) level and the default consumption location. */
export const stockItemSites = pgTable(
  "stock_item_sites",
  {
    itemId: integer()
      .notNull()
      .references(() => stockItems.id, { onDelete: "cascade" }),
    branchId: integer()
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    par: qty().notNull().default(0),
    defaultLocationId: integer().references(() => storageLocations.id, { onDelete: "set null" }),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.branchId] })],
);

export const suppliers = pgTable("suppliers", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  name: text().notNull(),
  phone: text(),
  notes: text(),
  active: boolean().notNull().default(true),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/** Which items a supplier delivers (for the reorder list). */
export const supplierItems = pgTable(
  "supplier_items",
  {
    supplierId: integer()
      .notNull()
      .references(() => suppliers.id, { onDelete: "cascade" }),
    itemId: integer()
      .notNull()
      .references(() => stockItems.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.supplierId, t.itemId] })],
);

/** Product recipe (bill of materials). sizeId null = applies to every size. */
export const recipeLines = pgTable(
  "recipe_lines",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    productId: integer()
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    sizeId: integer().references(() => productSizes.id, { onDelete: "cascade" }),
    itemId: integer()
      .notNull()
      .references(() => stockItems.id, { onDelete: "restrict" }),
    qty: qty().notNull(),
    sort: integer().notNull().default(0),
  },
  (t) => [index("recipe_lines_product_idx").on(t.productId), index("recipe_lines_item_idx").on(t.itemId)],
);

/**
 * What choosing an option does to stock.
 *  add:     +qty of itemId (extra shot = +9 g beans).
 *  replace: replacesItemId is swapped for itemId, at the same qty (qty null) or at qty (0 = remove).
 */
export const optionEffects = pgTable(
  "option_effects",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    optionId: integer()
      .notNull()
      .references(() => options.id, { onDelete: "cascade" }),
    kind: effectKind().notNull(),
    itemId: integer()
      .notNull()
      .references(() => stockItems.id, { onDelete: "restrict" }),
    replacesItemId: integer().references(() => stockItems.id, { onDelete: "cascade" }),
    qty: qty(),
  },
  (t) => [index("option_effects_option_idx").on(t.optionId)],
);

/** Sub-recipe: inputs that yield `yieldQty` of the output item (e.g. 1000 ml almond syrup). */
export const prepRecipes = pgTable("prep_recipes", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  outputItemId: integer()
    .notNull()
    .unique()
    .references(() => stockItems.id, { onDelete: "cascade" }),
  yieldQty: qty().notNull(),
  note: text(),
});

export const prepRecipeLines = pgTable(
  "prep_recipe_lines",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    prepId: integer()
      .notNull()
      .references(() => prepRecipes.id, { onDelete: "cascade" }),
    itemId: integer()
      .notNull()
      .references(() => stockItems.id, { onDelete: "restrict" }),
    qty: qty().notNull(),
  },
  (t) => [index("prep_recipe_lines_prep_idx").on(t.prepId)],
);

/**
 * Stock on hand, per site x location x batch. qty may go negative (a "deficit" batch): sales are
 * never blocked; incoming stock fills deficits first.
 */
export const stockBatches = pgTable(
  "stock_batches",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    itemId: integer()
      .notNull()
      .references(() => stockItems.id, { onDelete: "cascade" }),
    branchId: integer()
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    locationId: integer().references(() => storageLocations.id, { onDelete: "set null" }),
    qty: qty().notNull(),
    /** Cost per base unit when it came in, milli-fils. */
    costMf: integer().notNull().default(0),
    expiresOn: date({ mode: "string" }),
    receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** receipt | transfer | production | opening | count | deficit | return */
    source: text().notNull(),
    sourceRef: text(),
  },
  (t) => [index("stock_batches_item_branch_idx").on(t.itemId, t.branchId), index("stock_batches_location_idx").on(t.locationId)],
);

/** Every stock change. qty is signed, in base units. */
export const stockMovements = pgTable(
  "stock_movements",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    itemId: integer()
      .notNull()
      .references(() => stockItems.id, { onDelete: "cascade" }),
    branchId: integer()
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    locationId: integer().references(() => storageLocations.id, { onDelete: "set null" }),
    batchId: integer().references(() => stockBatches.id, { onDelete: "set null" }),
    type: movementType().notNull(),
    qty: qty().notNull(),
    unitCostMf: integer().notNull().default(0),
    /** order_item | transfer | count | receipt | production | waste | move */
    refType: text(),
    refId: text(),
    orderItemId: integer().references(() => orderItems.id, { onDelete: "set null" }),
    reason: wasteReason(),
    note: text(),
    staffId: integer().references(() => staff.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("stock_movements_branch_item_idx").on(t.branchId, t.itemId, t.createdAt),
    index("stock_movements_created_idx").on(t.createdAt),
    index("stock_movements_order_item_idx").on(t.orderItemId),
  ],
);

/** Idempotency marker: one row per order item that was deducted. reversedAt set when voided. */
export const saleDeductions = pgTable("sale_deductions", {
  orderItemId: integer()
    .primaryKey()
    .references(() => orderItems.id, { onDelete: "cascade" }),
  branchId: integer()
    .notNull()
    .references(() => branches.id, { onDelete: "cascade" }),
  deductedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  reversedAt: timestamp({ withTimezone: true }),
});

/** Products auto-hidden at a site because a tracked ingredient is out. itemIds = the culprits. */
export const productStockOut = pgTable(
  "product_stock_out",
  {
    productId: integer()
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    branchId: integer()
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    itemIds: integer().array().notNull().default(sql`'{}'::int[]`),
    since: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.productId, t.branchId] })],
);

export const stockReceipts = pgTable(
  "stock_receipts",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    branchId: integer()
      .notNull()
      .references(() => branches.id),
    supplierId: integer().references(() => suppliers.id, { onDelete: "set null" }),
    invoiceNo: text(),
    note: text(),
    /** fils */
    total: integer().notNull().default(0),
    staffId: integer().references(() => staff.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("stock_receipts_branch_idx").on(t.branchId, t.createdAt), index("stock_receipts_supplier_idx").on(t.supplierId)],
);

export const stockReceiptLines = pgTable("stock_receipt_lines", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  receiptId: integer()
    .notNull()
    .references(() => stockReceipts.id, { onDelete: "cascade" }),
  itemId: integer()
    .notNull()
    .references(() => stockItems.id),
  locationId: integer().references(() => storageLocations.id, { onDelete: "set null" }),
  /** In purchase units, as typed. */
  qtyPurchase: qty().notNull(),
  qtyBase: qty().notNull(),
  /** Price per purchase unit, fils. */
  unitPrice: integer().notNull(),
  costMf: integer().notNull(),
  expiresOn: date({ mode: "string" }),
  batchId: integer().references(() => stockBatches.id, { onDelete: "set null" }),
});

/** Branch <-> branch transfer or bakery dispatch. Stock is in transit while `sent`. */
export const stockTransfers = pgTable(
  "stock_transfers",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    fromBranchId: integer()
      .notNull()
      .references(() => branches.id),
    toBranchId: integer()
      .notNull()
      .references(() => branches.id),
    status: transferStatus().notNull().default("sent"),
    note: text(),
    sentBy: integer().references(() => staff.id, { onDelete: "set null" }),
    sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    receivedBy: integer().references(() => staff.id, { onDelete: "set null" }),
    receivedAt: timestamp({ withTimezone: true }),
    receiveNote: text(),
    /** The branch manager checked the count (sent vs arrived). Null on a received transfer = waiting for them. */
    confirmedAt: timestamp({ withTimezone: true }),
    confirmedBy: integer().references(() => staff.id, { onDelete: "set null" }),
    /** Who drives it (the bakery fills these in when it sends). */
    driverName: text(),
    driverPlate: text(),
    driverPhone: text(),
  },
  (t) => [index("stock_transfers_to_idx").on(t.toBranchId, t.status), index("stock_transfers_from_idx").on(t.fromBranchId, t.status)],
);

export const stockTransferLines = pgTable(
  "stock_transfer_lines",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    transferId: integer()
      .notNull()
      .references(() => stockTransfers.id, { onDelete: "cascade" }),
    itemId: integer()
      .notNull()
      .references(() => stockItems.id),
    qtySent: qty().notNull(),
    /** null until received. qtySent - qtyReceived = shortage. */
    qtyReceived: qty(),
    unitCostMf: integer().notNull().default(0),
    /** Earliest expiry of the batches that left the source. */
    expiresOn: date({ mode: "string" }),
    toLocationId: integer().references(() => storageLocations.id, { onDelete: "set null" }),
  },
  (t) => [index("stock_transfer_lines_transfer_idx").on(t.transferId)],
);

/** Central bakery production: a prep recipe run or finished goods with a batch and expiry. */
export const productionRuns = pgTable(
  "production_runs",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    branchId: integer()
      .notNull()
      .references(() => branches.id),
    itemId: integer()
      .notNull()
      .references(() => stockItems.id),
    prepId: integer().references(() => prepRecipes.id, { onDelete: "set null" }),
    qty: qty().notNull(),
    locationId: integer().references(() => storageLocations.id, { onDelete: "set null" }),
    expiresOn: date({ mode: "string" }),
    costMf: integer().notNull().default(0),
    batchId: integer().references(() => stockBatches.id, { onDelete: "set null" }),
    staffId: integer().references(() => staff.id, { onDelete: "set null" }),
    note: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("production_runs_branch_idx").on(t.branchId, t.createdAt)],
);

/** Stock count of one location, submitted by staff and approved/rejected by a manager. */
export const stockCounts = pgTable(
  "stock_counts",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    branchId: integer()
      .notNull()
      .references(() => branches.id),
    locationId: integer()
      .notNull()
      .references(() => storageLocations.id),
    status: countStatus().notNull().default("submitted"),
    blind: boolean().notNull().default(false),
    staffId: integer().references(() => staff.id, { onDelete: "set null" }),
    submittedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    reviewedBy: integer().references(() => staff.id, { onDelete: "set null" }),
    reviewedAt: timestamp({ withTimezone: true }),
    note: text(),
    /** Sum of (counted - expected) x cost, fils. */
    varianceFils: integer().notNull().default(0),
  },
  (t) => [index("stock_counts_branch_status_idx").on(t.branchId, t.status)],
);

export const stockCountLines = pgTable(
  "stock_count_lines",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    countId: integer()
      .notNull()
      .references(() => stockCounts.id, { onDelete: "cascade" }),
    itemId: integer()
      .notNull()
      .references(() => stockItems.id),
    /** System quantity at that location when the count was submitted. */
    expectedQty: qty().notNull(),
    countedQty: qty().notNull(),
    unitCostMf: integer().notNull().default(0),
  },
  (t) => [index("stock_count_lines_count_idx").on(t.countId)],
);

/**
 * The owner asks a branch to count (one location, or every active location when locationId is
 * null). It is done once each requested location has a count submitted after createdAt that was
 * not rejected; that status is derived when read, so nothing has to be kept in sync.
 */
export const countRequests = pgTable(
  "count_requests",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    branchId: integer()
      .notNull()
      .references(() => branches.id),
    locationId: integer().references(() => storageLocations.id, { onDelete: "cascade" }),
    note: text(),
    requestedBy: integer().references(() => staff.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp({ withTimezone: true }),
    /** Set once every requested location was counted, so later changes to the locations can't reopen it. */
    doneAt: timestamp({ withTimezone: true }),
  },
  (t) => [index("count_requests_branch_idx").on(t.branchId, t.createdAt)],
);

/** Manual temperature readings of cold locations. */
export const tempLogs = pgTable(
  "temp_logs",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    locationId: integer()
      .notNull()
      .references(() => storageLocations.id, { onDelete: "cascade" }),
    branchId: integer()
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    temp: temp().notNull(),
    outOfRange: boolean().notNull().default(false),
    staffId: integer().references(() => staff.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("temp_logs_location_idx").on(t.locationId, t.createdAt)],
);

/** An out-of-range reading opens an alert until a manager resolves it with a note. */
export const tempAlerts = pgTable(
  "temp_alerts",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    locationId: integer()
      .notNull()
      .references(() => storageLocations.id, { onDelete: "cascade" }),
    branchId: integer()
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    logId: integer().references(() => tempLogs.id, { onDelete: "set null" }),
    temp: temp().notNull(),
    status: alertStatus().notNull().default("open"),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    resolvedBy: integer().references(() => staff.id, { onDelete: "set null" }),
    resolvedAt: timestamp({ withTimezone: true }),
    note: text(),
  },
  (t) => [
    index("temp_alerts_branch_status_idx").on(t.branchId, t.status),
    uniqueIndex("temp_alerts_one_open_uq").on(t.locationId).where(sql`${t.status} = 'open'`),
  ],
);

export type StorageLocation = typeof storageLocations.$inferSelect;
export type StockItem = typeof stockItems.$inferSelect;
export type StockItemSite = typeof stockItemSites.$inferSelect;
export type Supplier = typeof suppliers.$inferSelect;
export type RecipeLine = typeof recipeLines.$inferSelect;
export type OptionEffect = typeof optionEffects.$inferSelect;
export type PrepRecipe = typeof prepRecipes.$inferSelect;
export type PrepRecipeLine = typeof prepRecipeLines.$inferSelect;
export type StockBatch = typeof stockBatches.$inferSelect;
export type StockMovement = typeof stockMovements.$inferSelect;
export type StockTransfer = typeof stockTransfers.$inferSelect;
export type StockTransferLine = typeof stockTransferLines.$inferSelect;
export type StockCount = typeof stockCounts.$inferSelect;
export type StockCountLine = typeof stockCountLines.$inferSelect;
export type TempLog = typeof tempLogs.$inferSelect;
export type TempAlert = typeof tempAlerts.$inferSelect;
export type BaseUnit = (typeof baseUnit.enumValues)[number];
export type LocationType = (typeof locationType.enumValues)[number];
export type MovementType = (typeof movementType.enumValues)[number];
export type WasteReason = (typeof wasteReason.enumValues)[number];
export type TransferStatus = (typeof transferStatus.enumValues)[number];
export type CountStatus = (typeof countStatus.enumValues)[number];
