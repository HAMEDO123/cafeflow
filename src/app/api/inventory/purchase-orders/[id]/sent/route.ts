import type { NextRequest } from "next/server";
import { handle, intParam, staffActor } from "@/server/http";
import { markPurchaseSent } from "@/server/purchase-orders";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/inventory/purchase-orders/:id/sent  (the branch manager): the order went to the supplier on WhatsApp */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["manager"]);
  return markPurchaseSent(actor, intParam((await params).id));
});
