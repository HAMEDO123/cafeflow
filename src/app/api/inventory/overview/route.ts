import type { NextRequest } from "next/server";
import { handle, intParam, staffActor } from "@/server/http";
import { inventoryItems, inventoryKpis, stockAlerts } from "@/server/stock-reports";

/** GET /api/inventory/overview?branch=<id>|all: items (level vs par, days of cover), KPIs and alerts */
export const GET = handle(async (req: NextRequest) => {
  const { session } = await staffActor(req, ["admin"]);
  const q = req.nextUrl.searchParams.get("branch");
  const branchId = session.branchId ?? (q && q !== "all" ? intParam(q, "branch") : null);
  const items = await inventoryItems(branchId);
  const [kpis, alerts] = await Promise.all([inventoryKpis(branchId, items), stockAlerts(branchId)]);
  return { branchId, items, kpis, alerts };
});
