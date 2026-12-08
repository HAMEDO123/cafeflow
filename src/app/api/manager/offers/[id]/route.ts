import type { NextRequest } from "next/server";
import { offerInputSchema, offerPatchSchema } from "@/server/admin-offers";
import { deleteBranchOffer, setBranchOfferActive, updateBranchOffer } from "@/server/branch-menu";
import { handle, intParam, readJson, staffActor } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** PUT /api/manager/offers/:id {OfferInput}  (branch manager, their branch's offers only) */
export const PUT = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["manager"]);
  return updateBranchOffer(actor, intParam((await params).id), await readJson(req, offerInputSchema));
});

/** PATCH /api/manager/offers/:id {active} */
export const PATCH = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["manager"]);
  return setBranchOfferActive(actor, intParam((await params).id), (await readJson(req, offerPatchSchema)).active);
});

/** DELETE /api/manager/offers/:id */
export const DELETE = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["manager"]);
  await deleteBranchOffer(actor, intParam((await params).id));
  return { ok: true };
});
