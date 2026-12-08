import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { branches } from "./branches";
import { deliveryApp, itemStatus, onlinePayStatus, orderSource, orderStatus, orderType, paymentMethod, paymentStatus } from "./enums";
import { products } from "./menu";
import { shifts } from "./shifts";
import { staff } from "./staff";
import { tables } from "./tables";

export type SizeSnapshot = { id: number; nameAr: string; nameEn: string; price: number };
export type OptionSnapshot = {
  id: number;
  groupId: number;
  groupNameAr: string;
  groupNameEn: string;
  nameAr: string;
  nameEn: string;
  price: number;
};

/**
 * A sale the till rang up with no connection, uploaded later (src/server/pos-offline.ts).
 * `number` is what was printed on the receipt ("A-17"); the order gets its real number on upload.
 * `priceChanged` lists lines whose till price differs from the menu at that time (the till's price is kept: it's what was paid).
 */
export type OfflineInfo = {
  number: string;
  soldAt: string;
  syncedAt: string;
  priceChanged?: { productId: number | null; nameEn: string; sold: number; menu: number | null }[];
  /** The online try had reached the server (its reply was lost): that order was paid instead of a new one. */
  adopted?: boolean;
};

export const orders = pgTable(
  "orders",
  {
    id: uuid().primaryKey().defaultRandom(),
    branchId: integer()
      .notNull()
      .references(() => branches.id),
    /** Daily sequence per branch (1, 2, 3...), reset each business day (Asia/Amman). */
    number: integer().notNull(),
    businessDate: date({ mode: "string" }).notNull(),
    source: orderSource().notNull(),
    type: orderType().notNull().default("dine_in"),
    tableId: integer().references(() => tables.id, { onDelete: "set null" }),
    /** The table session (tables.session_id) this order belongs to, so a held table can still show its paid orders. */
    tableSession: text(),
    /** Drive-thru: the number called out, its own daily sequence per branch, and what the car looks like. */
    driveNumber: integer(),
    carInfo: text(),
    /** A delivery-app order: which app, and the app's own order number (shown to the courier). */
    deliveryApp: deliveryApp(),
    externalRef: text(),
    note: text(),
    status: orderStatus().notNull(),
    /** All amounts are fils, tax included. subtotal = sum of non-void item totals. */
    subtotal: integer().notNull().default(0),
    discount: integer().notNull().default(0),
    /** subtotal - discount - credit */
    total: integer().notNull().default(0),
    /** Refunds of a plain amount (no items handed back): they lower what the order is worth. */
    credit: integer().notNull().default(0),
    /** round(total * rate / (100 + rate)) */
    tax: integer().notNull().default(0),
    /** Sum of payments (gross collected). */
    paidTotal: integer().notNull().default(0),
    /** Sum of refunds. Net collected = paidTotal - refundedTotal. */
    refundedTotal: integer().notNull().default(0),
    paymentStatus: paymentStatus().notNull().default("unpaid"),
    createdBy: integer().references(() => staff.id, { onDelete: "set null" }),
    /** The name the guest gave when ordering (optional): staff call them by it, it prints on the receipt. */
    guestName: text(),
    /** Who brought it to the guest (marked it served, or handed it over at the drive-thru window). */
    servedBy: integer().references(() => staff.id, { onDelete: "set null" }),
    /** Set on a sale made while the till was offline (see OfflineInfo). */
    offline: jsonb().$type<OfflineInfo | null>(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex("orders_branch_day_number_uq").on(t.branchId, t.businessDate, t.number),
    uniqueIndex("orders_branch_day_drive_uq").on(t.branchId, t.businessDate, t.driveNumber),
    index("orders_branch_status_idx").on(t.branchId, t.status),
    index("orders_app_ref_idx").on(t.deliveryApp, t.externalRef),
    index("orders_table_idx").on(t.tableId),
    index("orders_created_idx").on(t.createdAt),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    productId: integer().references(() => products.id, { onDelete: "set null" }),
    nameAr: text().notNull(),
    nameEn: text().notNull(),
    size: jsonb().$type<SizeSnapshot | null>(),
    options: jsonb().$type<OptionSnapshot[]>().notNull().default(sql`'[]'::jsonb`),
    qty: integer().notNull(),
    /** Fils: size (or base) price + option prices, after any offer. */
    unitPrice: integer().notNull(),
    /** Percent off from a product offer when it was ordered (unitPrice is already the offer price). */
    offerPercent: integer(),
    /** unitPrice * qty */
    total: integer().notNull(),
    note: text(),
    status: itemStatus().notNull(),
    /** 1 = first batch, 2+ = "add more" rounds. */
    addedRound: integer().notNull().default(1),
    paid: boolean().notNull().default(false),
    voidReason: text(),
    /** Sent to be made (accepted), and made. A made item leaves the barista's screen. */
    acceptedAt: timestamp({ withTimezone: true }),
    /** Who accepted it (the waiter taking a QR round, the cashier ringing it up). */
    acceptedBy: integer().references(() => staff.id, { onDelete: "set null" }),
    preparedAt: timestamp({ withTimezone: true }),
    preparedBy: integer().references(() => staff.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("order_items_order_idx").on(t.orderId), index("order_items_to_make_idx").on(t.acceptedAt).where(sql`${t.preparedAt} is null and ${t.status} = 'accepted'`)],
);

/** Which phone a drive-thru order belongs to (a random id in its cookie). Apart from orders, so it never reaches staff screens. */
export const driveGuests = pgTable(
  "drive_guests",
  {
    orderId: uuid()
      .primaryKey()
      .references(() => orders.id, { onDelete: "cascade" }),
    guestKey: text().notNull(),
  },
  (t) => [index("drive_guests_key_idx").on(t.guestKey)],
);

export const payments = pgTable(
  "payments",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    shiftId: integer().references(() => shifts.id, { onDelete: "set null" }),
    staffId: integer().references(() => staff.id, { onDelete: "set null" }),
    method: paymentMethod().notNull(),
    /** Fils applied to the order. */
    amount: integer().notNull(),
    /** Cash handed over (>= amount). Equals amount for card/CliQ. */
    tendered: integer().notNull(),
    change: integer().notNull().default(0),
    /** A tip the guest added on top (fils); not part of the order's sales. */
    tip: integer().notNull().default(0),
    /** order_items ids when paying by item. */
    itemIds: jsonb().$type<number[] | null>(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("payments_order_idx").on(t.orderId), index("payments_shift_idx").on(t.shiftId)],
);

/**
 * A guest paying the bill from the menu (card or Apple Pay through the payment company). Started
 * with the amount owed then; once the company confirms, a `payments` row (method "online") is added.
 */
export const onlinePayments = pgTable(
  "online_payments",
  {
    id: uuid().primaryKey().defaultRandom(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    branchId: integer()
      .notNull()
      .references(() => branches.id),
    /** Fils for the bill, and the tip on top. */
    amount: integer().notNull(),
    tip: integer().notNull().default(0),
    status: onlinePayStatus().notNull().default("pending"),
    /** "test" or the company's name, and its reference for this payment. */
    provider: text().notNull(),
    providerRef: text(),
    /** Where the guest goes back to (the table's menu). */
    returnPath: text().notNull(),
    paymentId: integer().references(() => payments.id, { onDelete: "set null" }),
    /** Paid more than was still owed when it landed (the waiter took cash meanwhile): give back from the company's dashboard. */
    overpaid: integer().notNull().default(0),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    paidAt: timestamp({ withTimezone: true }),
  },
  (t) => [index("online_payments_order_idx").on(t.orderId)],
);

export const refunds = pgTable(
  "refunds",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    paymentId: integer()
      .notNull()
      .references(() => payments.id, { onDelete: "cascade" }),
    /** The shift the money left the drawer in (can differ from the payment's shift). */
    shiftId: integer().references(() => shifts.id, { onDelete: "set null" }),
    amount: integer().notNull(),
    reason: text(),
    /** order_items ids refunded (those items get voided). */
    itemIds: jsonb().$type<number[] | null>(),
    staffId: integer().references(() => staff.id, { onDelete: "set null" }),
    /** A refund given while the till was offline: the till's id for it (one refund can be several rows, one per payment). */
    clientId: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("refunds_order_idx").on(t.orderId), index("refunds_payment_idx").on(t.paymentId), index("refunds_client_idx").on(t.clientId)],
);

export type Order = typeof orders.$inferSelect;
export type OnlinePayment = typeof onlinePayments.$inferSelect;
export type OrderItem = typeof orderItems.$inferSelect;
export type Payment = typeof payments.$inferSelect;
export type Refund = typeof refunds.$inferSelect;
