import type { NextRequest } from "next/server";
import { offerInputSchema } from "@/server/admin-offers";
import { createBranchOffer, listBranchOffers } from "@/server/branch-menu";
import { handle, intParam, readJson, staffActor } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/manager/products/:id/offers  (branch manager): offers that apply at their branch, `mine` = theirs to change */
export const GET = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["manager"]);
  return listBranchOffers(actor, intParam((await params).id));
});

/** POST /api/manager/products/:id/offers {OfferInput}  (branch manager): an offer at their branch only */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["manager"]);
  return createBranchOffer(actor, intParam((await params).id), await readJson(req, offerInputSchema));
});
