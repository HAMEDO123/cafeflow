import type { NextRequest } from "next/server";
import { handle, intParam, readJson, staffActor } from "@/server/http";
import { voidItem } from "@/server/orders";
import { voidSchema } from "@/server/validation";

type Ctx = { params: Promise<{ id: string; itemId: string }> };

/** POST /api/orders/:id/items/:itemId/void {reason?, approval?}  (staff; waiters only pending items; a cashier needs a manager's approval for accepted ones) */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req);
  const { id, itemId } = await params;
  const { reason, approval } = await readJson(req, voidSchema);
  return voidItem(actor, id, intParam(itemId, "itemId"), reason, { approval });
});
