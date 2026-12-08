import type { NextRequest } from "next/server";
import { handle, staffActor } from "@/server/http";
import { getPosOrder } from "@/server/pos-orders";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/pos/orders/:id: order detail + discount breakdown. */
export const GET = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["pos"]);
  return getPosOrder((await params).id, actor);
});
