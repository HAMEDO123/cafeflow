import { boolean, index, integer, jsonb, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { branches } from "./branches";
import { orders } from "./orders";
import { staff } from "./staff";

/**
 * Who made the order (marked it made, normally the barista) and who served it (served it at the table
 * or handed it over; else who accepted it), as it was when the guest rated it. Ratings from before
 * this kept "barista" (made) and "cashier" (took it).
 */
export type FeedbackStaff = { role: "made" | "served" | "barista" | "cashier"; name: string }[];

/**
 * A guest's rating of one order (one per order): stars, what went wrong or well, an optional
 * comment and phone. The order's timings and staff are kept with it, so the branch manager sees
 * whether it was the bar or the service, and the owner sees it across branches.
 */
export const feedback = pgTable(
  "feedback",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    orderId: uuid()
      .notNull()
      .unique()
      .references(() => orders.id, { onDelete: "cascade" }),
    branchId: integer()
      .notNull()
      .references(() => branches.id),
    rating: smallint().notNull(),
    /** Issue keys (see FEEDBACK_ISSUES) when something went wrong. */
    issues: text().array().notNull().default([]),
    /** Praise keys (see FEEDBACK_PRAISE) when it went well. */
    praise: text().array().notNull().default([]),
    comment: text(),
    phone: text(),
    /** The guest asked the manager to call them. */
    callback: boolean().notNull().default(false),
    /** From placing the order to the last item made. */
    waitMinutes: integer(),
    /** From accepting the order to the last item made. */
    prepMinutes: integer(),
    staff: jsonb().$type<FeedbackStaff>().notNull().default([]),
    status: text({ enum: ["new", "resolved"] }).notNull().default("new"),
    resolvedBy: integer().references(() => staff.id, { onDelete: "set null" }),
    resolvedAt: timestamp({ withTimezone: true }),
    resolution: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("feedback_branch_created_idx").on(t.branchId, t.createdAt)],
);

export type Feedback = typeof feedback.$inferSelect;
