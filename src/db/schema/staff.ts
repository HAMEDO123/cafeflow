import { sql } from "drizzle-orm";
import { boolean, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { branches } from "./branches";
import { staffRole } from "./enums";

export const staff = pgTable(
  "staff",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    name: text().notNull(),
    role: staffRole().notNull(),
    pinHash: text(),
    email: text(),
    passwordHash: text(),
    /** null = all branches */
    branchId: integer().references(() => branches.id, { onDelete: "set null" }),
    active: boolean().notNull().default(true),
    /** Portals on top of the job's own one, e.g. a waiter who also counts stock. */
    portals: text().array().notNull().default(sql`'{}'::text[]`),
    /** Sessions signed before this are refused (PIN, password or job changed). */
    authChangedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("staff_email_uq").on(sql`lower(${t.email})`)],
);

export type Staff = typeof staff.$inferSelect;
