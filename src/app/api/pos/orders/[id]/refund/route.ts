import type { NextRequest } from "next/server";
import { handle, readJson, staffActor } from "@/server/http";
import { once } from "@/server/once";
import { refundWithApproval } from "@/server/pos-orders";
import { posRefundSchema } from "@/server/pos-validation";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/pos/orders/:id/refund {itemIds? | amount?, paymentId?, reason?, approval?} (manager approval) */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["pos"]);
  const { approval, requestId, ...input } = await readJson(req, posRefundSchema);
  const { id } = await params;
  return once(`refund:${actor.staffId}:${id}`, requestId, () => refundWithApproval(actor, id, input, approval));
});
