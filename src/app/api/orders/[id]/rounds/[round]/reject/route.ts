import type { NextRequest } from "next/server";
import { handle, intParam, readJson, staffActor } from "@/server/http";
import { rejectRound } from "@/server/orders";
import { reasonSchema } from "@/server/validation";

type Ctx = { params: Promise<{ id: string; round: string }> };

/** POST /api/orders/:id/rounds/:round/reject {reason?}  (staff) */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req);
  const { id, round } = await params;
  const { reason } = await readJson(req, reasonSchema);
  return rejectRound(actor, id, intParam(round, "round"), reason);
});
