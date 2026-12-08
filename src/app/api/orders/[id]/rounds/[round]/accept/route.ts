import type { NextRequest } from "next/server";
import { handle, intParam, staffActor } from "@/server/http";
import { acceptRound } from "@/server/orders";

type Ctx = { params: Promise<{ id: string; round: string }> };

/** POST /api/orders/:id/rounds/:round/accept  (staff) */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req);
  const { id, round } = await params;
  return acceptRound(actor, id, intParam(round, "round"));
});
