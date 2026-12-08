import type { NextRequest } from "next/server";
import { z } from "zod";
import { handle, intParam, readQuery, staffActor } from "@/server/http";
import { listMovements } from "@/server/stock-reports";

const types = ["all", "sale", "sale_reversal", "receive", "transfer_out", "transfer_in", "waste", "count_adjust", "production_in", "production_out", "move"] as const;

/** GET /api/inventory/movements?branch=<id>|all&type=&item=&limit= (grouped by cause) */
export const GET = handle(async (req: NextRequest) => {
  const { session } = await staffActor(req, ["admin"]);
  const q = readQuery(req, z.object({ branch: z.string().optional(), type: z.enum(types).optional(), item: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(200).optional() }));
  const branchId = session.branchId ?? (q.branch && q.branch !== "all" ? intParam(q.branch, "branch") : null);
  return listMovements({ branchId, type: q.type, itemId: q.item, limit: q.limit });
});
