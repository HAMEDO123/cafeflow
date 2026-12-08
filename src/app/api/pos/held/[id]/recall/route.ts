import type { NextRequest } from "next/server";
import { handle, intParam, staffActor } from "@/server/http";
import { recallHeld } from "@/server/pos-held";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/pos/held/:id/recall: returns the held ticket (with payload) and removes it from the list. */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["pos"]);
  return recallHeld(actor, intParam((await params).id));
});
