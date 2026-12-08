import { createOffer, listOffers, offerInputSchema } from "@/server/admin-offers";
import { requireOwner } from "@/server/admin-auth";
import { handle, intParam, readJson } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/admin/products/:id/offers  (owner): the product's percent-off offers */
export const GET = handle(async (_req, { params }: Ctx) => {
  await requireOwner();
  return listOffers(intParam((await params).id));
});

/** POST /api/admin/products/:id/offers {percent, branchIds, startsOn, endsOn, days, fromMinute, toMinute}  (owner) */
export const POST = handle(async (req, { params }: Ctx) => {
  await requireOwner();
  return createOffer(intParam((await params).id), await readJson(req, offerInputSchema));
});
