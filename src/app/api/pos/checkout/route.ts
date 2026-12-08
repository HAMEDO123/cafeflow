import type { NextRequest } from "next/server";
import { handle, readJson, staffActor } from "@/server/http";
import { once } from "@/server/once";
import { checkout } from "@/server/pos-orders";
import { checkoutSchema } from "@/server/pos-validation";

/** POST /api/pos/checkout: create or extend an order, then apply discounts. Returns PosOrderDetail. */
export const POST = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["pos"]);
  const { requestId, ...body } = await readJson(req, checkoutSchema);
  return once(`checkout:${actor.staffId}`, requestId, () => checkout(actor, { ...body, clientId: requestId }));
});
