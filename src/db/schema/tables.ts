import { boolean, integer, pgTable, text, timestamp, unique, uniqueIndex } from "drizzle-orm/pg-core";
import { branches } from "./branches";

export const tables = pgTable(
  "tables",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    branchId: integer()
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    label: text().notNull(),
    /** Random and unguessable. Printed in the table's QR code as /t/<token>. */
    token: text().notNull().unique(),
    active: boolean().notNull().default(true),
    sort: integer().notNull().default(0),
    /**
     * The guest phone holding the table (matches its table cookie). Set by the first QR order,
     * cleared only by staff ("clear table"); while set, other phones scanning the QR see "busy".
     */
    sessionId: text(),
    sessionStartedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex("tables_branch_label_uq").on(t.branchId, t.label),
    // Target of orders_table_branch_fk (migration 0010): an order can't be at one branch and on
    // another branch's table. A trigger there also refuses to move a table or an order to another
    // branch, so a printed QR code stays with its branch for good.
    unique("tables_id_branch_uq").on(t.id, t.branchId),
  ],
);

export type Table = typeof tables.$inferSelect;
