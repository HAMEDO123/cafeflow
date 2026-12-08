import "server-only";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { orders, tables, waiterCalls, type Order, type Table } from "@/db/schema";
import { OPEN_STATUSES } from "./orders";

export type TableStatus = Omit<Table, "sessionId"> & {
  /** A guest phone holds the table (it stays held after payment until staff clear it). */
  occupied: boolean;
  /** Held table with no open order: the guests' latest paid (closed) order, still shown to the waiter. */
  lastOrderId: string | null;
  order: Pick<
    Order,
    "id" | "number" | "status" | "source" | "total" | "paidTotal" | "refundedTotal" | "paymentStatus" | "createdAt" | "updatedAt"
  > | null;
  /** Rounds of the open order still waiting for a waiter. */
  pendingRounds: number[];
  openCalls: { id: number; kind: "waiter" | "bill"; createdAt: Date }[];
};

/** Live table board for a branch: each table with its open order (if any) and open calls. */
export async function listTablesWithStatus(branchId: number): Promise<TableStatus[]> {
  const rows = await db.query.tables.findMany({
    where: and(eq(tables.branchId, branchId), eq(tables.active, true)),
    orderBy: [asc(tables.sort), asc(tables.id)],
    with: {
      orders: {
        where: inArray(orders.status, OPEN_STATUSES),
        orderBy: (o, { desc }) => [desc(o.createdAt)],
        limit: 1,
        with: { items: { columns: { addedRound: true, status: true } } },
      },
      calls: {
        where: eq(waiterCalls.status, "open"),
        columns: { id: true, kind: true, createdAt: true },
      },
    },
  });
  // Latest closed order of each held table's current session.
  const held = rows.filter((r) => r.sessionId).map((r) => r.id);
  const closed = held.length
    ? await db
        .select({ id: orders.id, tableId: orders.tableId, tableSession: orders.tableSession })
        .from(orders)
        .innerJoin(tables, and(eq(tables.id, orders.tableId), eq(tables.sessionId, orders.tableSession)))
        .where(and(inArray(orders.tableId, held), eq(orders.status, "closed")))
        .orderBy(desc(orders.closedAt))
    : [];
  const lastClosed = new Map<number, string>();
  for (const c of closed) if (c.tableId !== null && !lastClosed.has(c.tableId)) lastClosed.set(c.tableId, c.id);

  return rows.map(({ orders: open, calls, sessionId, ...table }) => {
    const o = open[0];
    const pendingRounds = o ? [...new Set(o.items.filter((i) => i.status === "pending").map((i) => i.addedRound))].sort((a, b) => a - b) : [];
    return {
      ...table,
      occupied: !!sessionId,
      lastOrderId: open.length ? null : (lastClosed.get(table.id) ?? null),
      order: o
        ? {
            id: o.id,
            number: o.number,
            status: o.status,
            source: o.source,
            total: o.total,
            paidTotal: o.paidTotal,
            refundedTotal: o.refundedTotal,
            paymentStatus: o.paymentStatus,
            createdAt: o.createdAt,
            updatedAt: o.updatedAt,
          }
        : null,
      pendingRounds,
      openCalls: calls,
    };
  });
}

export async function getTableByToken(token: string): Promise<Table | undefined> {
  const [table] = await db.select().from(tables).where(eq(tables.token, token));
  return table;
}

export async function listTables(branchId: number): Promise<Table[]> {
  return db.select().from(tables).where(eq(tables.branchId, branchId)).orderBy(asc(tables.sort), asc(tables.id));
}
