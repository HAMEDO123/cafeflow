import { index, integer, numeric, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { branches } from "./branches";
import { stockItems, stockReceipts, suppliers } from "./inventory";
import { staff } from "./staff";

/**
 * A branch's order from a supplier. The manager picks what to order (the suggested list), the
 * order goes to the supplier on WhatsApp and waits; when the goods come, receiving it fills the
 * delivery from the order and records what arrived against what was ordered.
 */
export const purchaseOrders = pgTable(
  "purchase_orders",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    branchId: integer()
      .notNull()
      .references(() => branches.id),
    supplierId: integer().references(() => suppliers.id, { onDelete: "set null" }),
    /** Kept so an order still reads right after the supplier is renamed or removed. */
    supplierName: text().notNull(),
    status: text({ enum: ["ordered", "received", "cancelled"] }).notNull().default("ordered"),
    note: text(),
    /** fils, at the cost known when ordering */
    estimateFils: integer().notNull().default(0),
    orderedBy: integer().references(() => staff.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Last time the order was sent to the supplier on WhatsApp (null = not sent from here). */
    sentAt: timestamp({ withTimezone: true }),
    receiptId: integer().references(() => stockReceipts.id, { onDelete: "set null" }),
    receivedAt: timestamp({ withTimezone: true }),
    receivedBy: integer().references(() => staff.id, { onDelete: "set null" }),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelledBy: integer().references(() => staff.id, { onDelete: "set null" }),
  },
  (t) => [index("purchase_orders_branch_status_idx").on(t.branchId, t.status), index("purchase_orders_supplier_idx").on(t.supplierId)],
);

export const purchaseOrderLines = pgTable(
  "purchase_order_lines",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    orderId: integer()
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "cascade" }),
    itemId: integer()
      .notNull()
      .references(() => stockItems.id),
    /** Purchase units (boxes, litres...), as ordered. */
    qty: numeric({ precision: 14, scale: 4, mode: "number" }).notNull(),
    /** fils per purchase unit, the expected price */
    unitPrice: integer().notNull().default(0),
    /** Purchase units that arrived (set when the order is received). */
    qtyReceived: numeric({ precision: 14, scale: 4, mode: "number" }),
  },
  (t) => [index("purchase_order_lines_order_idx").on(t.orderId)],
);

export type PurchaseOrder = typeof purchaseOrders.$inferSelect;
export type PurchaseOrderLine = typeof purchaseOrderLines.$inferSelect;
