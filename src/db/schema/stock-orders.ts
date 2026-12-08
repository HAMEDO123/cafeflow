import { index, integer, numeric, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { branches } from "./branches";
import { stockItems, stockTransfers } from "./inventory";
import { staff } from "./staff";

/**
 * A branch manager's order from the central bakery. The bakery sees it on its Send screen and
 * sends it (a transfer); sending to the branch marks its open orders as sent.
 */
export const stockOrders = pgTable(
  "stock_orders",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    branchId: integer()
      .notNull()
      .references(() => branches.id),
    status: text({ enum: ["open", "sent", "cancelled"] }).notNull().default("open"),
    note: text(),
    requestedBy: integer().references(() => staff.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp({ withTimezone: true }),
    sentBy: integer().references(() => staff.id, { onDelete: "set null" }),
    transferId: integer().references(() => stockTransfers.id, { onDelete: "set null" }),
    /** The bakery couldn't send it: why (cancelled by the bakery). */
    reply: text(),
  },
  (t) => [index("stock_orders_branch_status_idx").on(t.branchId, t.status)],
);

export const stockOrderLines = pgTable(
  "stock_order_lines",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    orderId: integer()
      .notNull()
      .references(() => stockOrders.id, { onDelete: "cascade" }),
    itemId: integer()
      .notNull()
      .references(() => stockItems.id),
    /** Base units (g / ml / pcs). */
    qty: numeric({ precision: 14, scale: 4, mode: "number" }).notNull(),
  },
  (t) => [index("stock_order_lines_order_idx").on(t.orderId)],
);

export type StockOrder = typeof stockOrders.$inferSelect;
