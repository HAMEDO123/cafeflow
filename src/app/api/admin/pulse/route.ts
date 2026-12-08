import type { NextRequest } from "next/server";
import { z } from "zod";
import { handle, readQuery, staffActor } from "@/server/http";
import { latestOrders } from "@/server/pulse";

const query = z.object({ branch: z.coerce.number().int().positive().optional(), app: z.string().optional() });

/** GET /api/admin/pulse[?branch]: the latest orders (a manager: of their branch) */
export const GET = handle(async (req: NextRequest) => {
  const { session } = await staffActor(req, ["admin"], ["owner", "manager"]);
  return latestOrders(session.branchId ?? readQuery(req, query).branch ?? null);
});
