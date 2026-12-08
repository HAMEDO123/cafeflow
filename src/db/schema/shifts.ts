import { sql } from "drizzle-orm";
import { integer, pgEnum, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { branches } from "./branches";
import { staff } from "./staff";

/** Which drawer: the counter, or the drive-thru window (its own cashier and cash). */
export const shiftKind = pgEnum("shift_kind", ["counter", "drive"]);
export type ShiftKind = (typeof shiftKind.enumValues)[number];

export const shifts = pgTable(
  "shifts",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    branchId: integer()
      .notNull()
      .references(() => branches.id),
    staffId: integer()
      .notNull()
      .references(() => staff.id),
    openedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    openingCash: integer().notNull().default(0),
    closedAt: timestamp({ withTimezone: true }),
    countedCash: integer(),
    expectedCash: integer(),
    note: text(),
    kind: shiftKind().notNull().default("counter"),
  },
  // At most one open shift per staff member.
  (t) => [
    uniqueIndex("shifts_one_open_per_staff_uq").on(t.staffId).where(sql`${t.closedAt} is null`),
    // One drive-thru window per branch at a time.
    uniqueIndex("shifts_one_drive_till_uq").on(t.branchId).where(sql`${t.kind} = 'drive' and ${t.closedAt} is null`),
  ],
);

export type Shift = typeof shifts.$inferSelect;
