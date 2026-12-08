import { deleteOffer, offerInputSchema, offerPatchSchema, setOfferActive, updateOffer } from "@/server/admin-offers";
import { requireOwner } from "@/server/admin-auth";
import { handle, intParam, readJson } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** PUT /api/admin/offers/:id {OfferInput}  (owner): change an offer */
export const PUT = handle(async (req, { params }: Ctx) => {
  await requireOwner();
  return updateOffer(intParam((await params).id), await readJson(req, offerInputSchema));
});

/** PATCH /api/admin/offers/:id {active}  (owner): switch it on or off */
export const PATCH = handle(async (req, { params }: Ctx) => {
  await requireOwner();
  return setOfferActive(intParam((await params).id), (await readJson(req, offerPatchSchema)).active);
});

/** DELETE /api/admin/offers/:id  (owner) */
export const DELETE = handle(async (_req, { params }: Ctx) => {
  await requireOwner();
  await deleteOffer(intParam((await params).id));
  return { ok: true };
});
