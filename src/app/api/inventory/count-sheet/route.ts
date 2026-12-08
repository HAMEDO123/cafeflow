import type { NextRequest } from "next/server";
import { z } from "zod";
import { branchFor, handle, readQuery, staffActor } from "@/server/http";
import { countSheet } from "@/server/stock-ops";

/**
 * GET /api/inventory/count-sheet?location=<id>[&branch=<id>]: items expected at a location.
 * The /stock phone app counts blind: it gets the items without the expected qty or cost, so the
 * person counting can't copy the system's number. Managers see the variance when they review.
 */
export const GET = handle(async (req: NextRequest) => {
  const { session } = await staffActor(req, ["stock", "admin"]);
  const { location } = readQuery(req, z.object({ location: z.coerce.number().int().positive() }).passthrough());
  const rows = await countSheet(branchFor(session, req), location);
  if (session.app !== "stock" && session.app !== "bakery") return rows;
  return rows.map(({ itemId, nameAr, nameEn, baseUnit, purchaseFactor, purchaseUnitAr, purchaseUnitEn }) => ({ itemId, nameAr, nameEn, baseUnit, purchaseFactor, purchaseUnitAr, purchaseUnitEn }));
});
