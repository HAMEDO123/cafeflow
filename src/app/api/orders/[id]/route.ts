import type { NextRequest } from "next/server";
import { handle, staffActor } from "@/server/http";
import { getOrder } from "@/server/orders";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/orders/:id  (staff): order + items + payments + refunds */
export const GET = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req);
  return getOrder((await params).id, actor);
});
