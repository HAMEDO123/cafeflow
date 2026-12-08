import type { NextRequest } from "next/server";
import { handle, staffActor } from "@/server/http";
import { negativeStockProducts } from "@/server/stock";

/** GET /api/inventory/short: products at the session's branch with a tracked ingredient below zero (POS manager badge) */
export const GET = handle(async (req: NextRequest) => {
  const { session } = await staffActor(req, ["pos", "stock", "admin"], ["manager", "owner"]);
  if (session.branchId === null) return [];
  return negativeStockProducts(session.branchId);
});
