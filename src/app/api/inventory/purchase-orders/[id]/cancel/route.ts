import type { NextRequest } from "next/server";
import { handle, intParam, staffActor } from "@/server/http";
import { cancelPurchaseOrder } from "@/server/purchase-orders";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/inventory/purchase-orders/:id/cancel  (the branch manager): take back an order that hasn't come */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["manager"]);
  return cancelPurchaseOrder(actor, intParam((await params).id));
});
