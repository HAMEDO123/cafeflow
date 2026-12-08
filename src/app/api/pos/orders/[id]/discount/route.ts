import type { NextRequest } from "next/server";
import { handle, readJson, staffActor } from "@/server/http";
import { applyDiscounts } from "@/server/pos-orders";
import { orderDiscountSchema } from "@/server/pos-validation";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/pos/orders/:id/discount {lines:[{itemId,kind,value}], order, approval?} */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["pos"]);
  const { approval, ...input } = await readJson(req, orderDiscountSchema);
  return applyDiscounts(actor, (await params).id, input, approval);
});
