import type { NextRequest } from "next/server";
import { z } from "zod";
import type { OrderStatus } from "@/db/schema";
import { branchFor, handle, readJson, readQuery, staffActor } from "@/server/http";
import { createPosOrder, listOrders } from "@/server/orders";
import { posOrderSchema } from "@/server/validation";

const STATUSES: OrderStatus[] = ["pending", "accepted", "ready", "served", "closed", "cancelled"];
const query = z.object({
  status: z.string().optional(), // "open" (default) | "all" | comma list
  source: z.enum(["qr", "pos"]).optional(),
  table: z.coerce.number().int().positive().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
});

/** GET /api/orders?status=open|all|pending,accepted&source=&table=&date=&limit=  (staff) */
export const GET = handle(async (req: NextRequest) => {
  const { session } = await staffActor(req);
  const q = readQuery(req, query);
  let status: "open" | "all" | OrderStatus[] = "open";
  if (q.status === "all") status = "all";
  else if (q.status && q.status !== "open") status = STATUSES.filter((s) => q.status!.split(",").includes(s));
  return listOrders({ branchId: branchFor(session, req), status, source: q.source, tableId: q.table, date: q.date, limit: q.limit });
});

/** POST /api/orders {type, tableId?, items, note?}  (cashier/manager/owner): POS order */
export const POST = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req);
  return createPosOrder(actor, await readJson(req, posOrderSchema));
});
