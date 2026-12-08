import { index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { branches } from "./branches";
import { orders } from "./orders";
import { staff } from "./staff";

/**
 * POS-only tables (owned by the POS agent): held tickets, the discount breakdown of an order
 * and the manager-approval audit log.
 */

export type DiscountKind = "amount" | "percent";
/** amount: fils off. percent: 0-100 of the line (or of the order after line discounts). */
export type DiscountRule = { kind: DiscountKind; value: number };
export type LineDiscountRecord = DiscountRule & { itemId: number; amount: number };
export type OrderDiscountRecord = DiscountRule & { amount: number };

/** A parked (held) cashier ticket: the client's ticket state, recalled later by any cashier at the branch. */
export const posHeldTickets = pgTable(
  "pos_held_tickets",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    branchId: integer()
      .notNull()
      .references(() => branches.id),
    staffId: integer().references(() => staff.id, { onDelete: "set null" }),
    label: text().notNull(),
    /** Client ticket snapshot (lines, type, table, discounts, linked order id). Prices are re-checked on checkout. */
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    /** Display total in fils at the time it was held. */
    total: integer().notNull().default(0),
    itemsCount: integer().notNull().default(0),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("pos_held_branch_idx").on(t.branchId)],
);

/** How an order's `discount` is made up (line discounts + an order discount), for receipts and audits. */
export const posOrderDiscounts = pgTable("pos_order_discounts", {
  orderId: uuid()
    .primaryKey()
    .references(() => orders.id, { onDelete: "cascade" }),
  lines: jsonb().$type<LineDiscountRecord[]>().notNull(),
  orderDiscount: jsonb().$type<OrderDiscountRecord | null>(),
  approvedBy: integer().references(() => staff.id, { onDelete: "set null" }),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/** Manager approvals given at the POS (discounts, refunds). */
export const posApprovals = pgTable(
  "pos_approvals",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    branchId: integer()
      .notNull()
      .references(() => branches.id),
    action: text().notNull(),
    orderId: uuid().references(() => orders.id, { onDelete: "set null" }),
    managerId: integer().references(() => staff.id, { onDelete: "set null" }),
    staffId: integer().references(() => staff.id, { onDelete: "set null" }),
    amount: integer().notNull().default(0),
    details: jsonb().$type<Record<string, unknown>>(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("pos_approvals_order_idx").on(t.orderId)],
);

export type PosHeldTicket = typeof posHeldTickets.$inferSelect;
export type PosOrderDiscount = typeof posOrderDiscounts.$inferSelect;
export type PosApproval = typeof posApprovals.$inferSelect;
