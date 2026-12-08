import type { NextRequest } from "next/server";
import { handle, intParam, readJson, staffActor } from "@/server/http";
import { setItemSite } from "@/server/stock-ops";
import { itemSiteSchema } from "@/server/stock-validation";

type Ctx = { params: Promise<{ id: string }> };

/** PUT /api/inventory/stock-items/:id/site {branchId, par, defaultLocationId?}: par level and default location at a site */
export const PUT = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin", "stock"]);
  return setItemSite(actor, { itemId: intParam((await params).id), ...(await readJson(req, itemSiteSchema)) });
});
