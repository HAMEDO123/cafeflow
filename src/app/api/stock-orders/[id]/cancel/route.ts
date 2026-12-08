import type { NextRequest } from "next/server";
import { handle, intParam, staffActor } from "@/server/http";
import { cancelStockOrder } from "@/server/stock-orders";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/stock-orders/:id/cancel  (the branch manager): take back an order the bakery hasn't sent */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["manager"]);
  return cancelStockOrder(actor, intParam((await params).id));
});
