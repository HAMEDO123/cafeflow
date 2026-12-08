import { sql } from "drizzle-orm";
import { index, integer, pgTable, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { callKind, callStatus } from "./enums";
import { staff } from "./staff";
import { tables } from "./tables";

export const waiterCalls = pgTable(
  "waiter_calls",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    tableId: integer()
      .notNull()
      .references(() => tables.id, { onDelete: "cascade" }),
    kind: callKind().notNull(),
    status: callStatus().notNull().default("open"),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    doneAt: timestamp({ withTimezone: true }),
    doneBy: integer().references(() => staff.id, { onDelete: "set null" }),
  },
  (t) => [index("waiter_calls_table_status_idx").on(t.tableId, t.status), uniqueIndex("waiter_calls_one_open_uq").on(t.tableId, t.kind).where(sql`${t.status} = 'open'`)],
);

export type WaiterCall = typeof waiterCalls.$inferSelect;
