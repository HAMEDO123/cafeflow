import type { NextRequest } from "next/server";
import { handle, readJson, staffActor } from "@/server/http";
import { reorderLocations, reorderSchema } from "@/server/stock-admin";

/** PUT /api/inventory/locations/order {branchId, ids}: the site's locations in their new display order */
export const PUT = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["admin", "stock"]);
  return reorderLocations(actor, await readJson(req, reorderSchema));
});
