import type { NextRequest } from "next/server";
import { handle, intParam, readJson, staffActor } from "@/server/http";
import { setItemDefaultLocation } from "@/server/stock-ops";
import { itemLocationSchema } from "@/server/stock-validation";

type Ctx = { params: Promise<{ id: string }> };

/** PUT /api/inventory/stock-items/:id/location {branchId, locationId|null}: where the item is taken from at a site (keeps its par) */
export const PUT = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin", "stock"]);
  return setItemDefaultLocation(actor, { itemId: intParam((await params).id), ...(await readJson(req, itemLocationSchema)) });
});
