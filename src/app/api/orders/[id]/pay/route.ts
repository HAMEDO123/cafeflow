import type { NextRequest } from "next/server";
import { handle, readJson, staffActor } from "@/server/http";
import { once } from "@/server/once";
import { pay } from "@/server/orders";
import { paySchema } from "@/server/validation";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/orders/:id/pay {method, amount?, tendered?, itemIds?, close?}  (cashier/manager/owner, open shift) */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req);
  const { requestId, ...body } = await readJson(req, paySchema);
  const { id } = await params;
  return once(`pay:${actor.staffId}:${id}`, requestId, () => pay(actor, id, body));
});
