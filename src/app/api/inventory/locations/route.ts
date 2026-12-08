import type { NextRequest } from "next/server";
import { branchFor, handle, readJson, staffActor } from "@/server/http";
import { locationSchema, saveLocation } from "@/server/stock-admin";
import { listLocations } from "@/server/stock-ops";

/** GET /api/inventory/locations[?branch=<id>] */
export const GET = handle(async (req: NextRequest) => {
  const { session } = await staffActor(req, ["stock", "admin"]);
  return listLocations(branchFor(session, req));
});

/** POST /api/inventory/locations {branchId, nameAr, nameEn, type, tempMin, tempMax, active?} */
export const POST = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["admin", "stock"]);
  return saveLocation(actor, null, await readJson(req, locationSchema));
});
