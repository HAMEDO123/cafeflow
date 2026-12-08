import "server-only";
import { randomBytes } from "node:crypto";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branches, orders, tables, type Table } from "@/db/schema";
import { conflict, invalid, notFound } from "./errors";

/** Admin: tables and their QR tokens. Owner only (checked by the route handlers). */

const label = z.string().trim().min(1).max(30);
export const tableCreateSchema = z.object({
  branchId: z.number().int().positive(),
  /** One label, or several at once ("1-10" style ranges are expanded by the client). */
  labels: z.array(label).min(1).max(100),
});
export const tablePatchSchema = z.object({ label: label.optional(), active: z.boolean().optional(), regenerateToken: z.boolean().optional() });

/** 16 url-safe random characters (96 bits). */
export function newTableToken(): string {
  return randomBytes(12).toString("base64url");
}

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "23505" || e?.cause?.code === "23505";
}

export async function listTablesForAdmin(branchId: number): Promise<Table[]> {
  return db.select().from(tables).where(eq(tables.branchId, branchId)).orderBy(asc(tables.sort), asc(tables.id));
}

export type BranchTables = { id: number; nameAr: string; nameEn: string; slug: string; tables: number; active: number; cashiers: number; waiters: number; /** drive-thru */ driveToken: string | null; driveActive: boolean; driveOpen: boolean; /** order ahead */ pickupToken: string | null; pickupActive: boolean };

/**
 * Every store branch with its QR tables and who can receive their orders. A branch without its own
 * codes must not borrow another's: their orders would go to that other branch.
 */
export async function tablesOverview(): Promise<BranchTables[]> {
  const rows = await db.execute<BranchTables>(sql`
    select b.id, b.name_ar as "nameAr", b.name_en as "nameEn", b.slug, b.drive_token as "driveToken", b.drive_active as "driveActive", b.drive_open as "driveOpen", b.pickup_token as "pickupToken", b.pickup_active as "pickupActive",
      (select count(*)::int from tables t where t.branch_id = b.id) as tables,
      (select count(*)::int from tables t where t.branch_id = b.id and t.active) as active,
      (select count(*)::int from staff s where s.active and s.pin_hash is not null and (s.branch_id is null or s.branch_id = b.id) and (s.role = 'cashier' or 'pos' = any(s.portals))) as cashiers,
      (select count(*)::int from staff s where s.active and s.pin_hash is not null and (s.branch_id is null or s.branch_id = b.id) and (s.role = 'waiter' or 'waiter' = any(s.portals))) as waiters
    from branches b where b.active and b.kind = 'store' order by b.sort, b.id`);
  return rows.rows;
}

export async function getTablesByIds(ids: number[]): Promise<Table[]> {
  if (!ids.length) return [];
  return db.select().from(tables).where(inArray(tables.id, ids)).orderBy(asc(tables.sort), asc(tables.id));
}

export async function createTables(input: z.infer<typeof tableCreateSchema>): Promise<Table[]> {
  const labels = [...new Set(input.labels)];
  const [branch] = await db.select().from(branches).where(eq(branches.id, input.branchId));
  if (!branch || !branch.active || branch.kind !== "store") throw invalid("invalid_input", "Tables belong to a store branch");
  try {
    return await db.transaction(async (tx) => {
      const [{ max }] = await tx
        .select({ max: sql<number>`coalesce(max(${tables.sort}), -1)::int` })
        .from(tables)
        .where(eq(tables.branchId, input.branchId));
      return tx
        .insert(tables)
        .values(labels.map((l, i) => ({ branchId: input.branchId, label: l, token: newTableToken(), sort: max + 1 + i })))
        .returning();
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict("table_label_taken", "A table with this label already exists");
    throw err;
  }
}

export async function updateTable(tableId: number, patch: z.infer<typeof tablePatchSchema>): Promise<Table> {
  const set: Partial<Table> = {};
  if (patch.label !== undefined) set.label = patch.label;
  if (patch.active === false) {
    // A hidden table could never be cleared by the waiter.
    const [busy] = await db.execute<{ held: boolean }>(sql`select t.session_id is not null or exists (select 1 from orders o where o.table_id = t.id and o.status in ('pending','accepted','ready','served')) as held from tables t where t.id = ${tableId}`).then((r) => r.rows);
    if (busy?.held) throw conflict("table_in_use", "Clear the table first");
  }
  if (patch.active !== undefined) set.active = patch.active;
  if (patch.regenerateToken) set.token = newTableToken();
  if (!Object.keys(set).length) {
    const [row] = await db.select().from(tables).where(eq(tables.id, tableId));
    if (!row) throw notFound("table", { tableId });
    return row;
  }
  try {
    const [row] = await db.update(tables).set(set).where(eq(tables.id, tableId)).returning();
    if (!row) throw notFound("table", { tableId });
    return row;
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict("table_label_taken", "A table with this label already exists");
    throw err;
  }
}

/** Deletes a table that never had orders; otherwise deactivate it instead (keeps order history). */
export async function deleteTable(tableId: number): Promise<void> {
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(orders).where(eq(orders.tableId, tableId));
  if (count > 0) throw conflict("table_in_use", "Deactivate the table instead");
  const res = await db.delete(tables).where(eq(tables.id, tableId)).returning({ id: tables.id });
  if (!res.length) throw notFound("table", { tableId });
}
