import "server-only";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { branches, orderItems, orders, products, tables } from "@/db/schema";
import { salesReport } from "./reports";
import { addDays } from "./time";

/** Small live reads for the panels: the latest orders, and a figure asked for in the command menu. */
export type PulseOrder = { id: string; number: number; source: "qr" | "pos"; total: number; createdAt: string; branchAr: string; branchEn: string; table: string | null; drive: number | null; guest: string | null; items: { nameAr: string; nameEn: string; qty: number }[] };

export async function latestOrders(branchId: number | null, limit = 7): Promise<PulseOrder[]> {
  const rows = await db
    .select({ id: orders.id, number: orders.number, source: orders.source, total: orders.total, createdAt: orders.createdAt, branchAr: branches.nameAr, branchEn: branches.nameEn, table: tables.label, drive: orders.driveNumber, guest: orders.guestName })
    .from(orders)
    .innerJoin(branches, eq(branches.id, orders.branchId))
    .leftJoin(tables, eq(tables.id, orders.tableId))
    .where(and(branchId === null ? undefined : eq(orders.branchId, branchId), sql`${orders.status} <> 'cancelled'`))
    .orderBy(desc(orders.createdAt))
    .limit(limit);
  const items = rows.length
    ? await db
        .select({ orderId: orderItems.orderId, nameAr: orderItems.nameAr, nameEn: orderItems.nameEn, qty: orderItems.qty })
        .from(orderItems)
        .where(
          and(
            inArray(
              orderItems.orderId,
              rows.map((r) => r.id),
            ),
            sql`${orderItems.status} <> 'void'`,
          ),
        )
    : [];
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), items: items.filter((i) => i.orderId === r.id).map(({ nameAr, nameEn, qty }) => ({ nameAr, nameEn, qty })) }));
}

export type QuickAnswer = { sales: number; orders: number; average: number; before: number; top: { nameAr: string; nameEn: string; qty: number } | null };

/** Sales of a period, against the same number of days before it. */
export async function quickAnswer(branchId: number | null, from: string, to: string): Promise<QuickAnswer> {
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  const [now, before] = await Promise.all([salesReport({ branchId, from, to, topLimit: 1 }), salesReport({ branchId, from: addDays(from, -days), to: addDays(to, -days), topLimit: 1 })]);
  const top = now.topItems[0];
  return { sales: now.summary.sales, orders: now.summary.orders, average: now.summary.averageOrder, before: before.summary.sales, top: top ? { nameAr: top.nameAr, nameEn: top.nameEn, qty: top.qty } : null };
}

/** Photos of products, by id. */
export async function productImages(ids: (number | null)[]): Promise<Record<number, string>> {
  const list = ids.filter((x): x is number => x !== null);
  if (!list.length) return {};
  const rows = await db.select({ id: products.id, image: products.image }).from(products).where(inArray(products.id, list));
  return Object.fromEntries(rows.flatMap((r) => (r.image ? [[r.id, r.image]] : [])));
}
