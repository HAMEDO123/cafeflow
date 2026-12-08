import type { NextRequest } from "next/server";
import { handle, intParam, staffActor } from "@/server/http";
import { discardHeld } from "@/server/pos-held";

type Ctx = { params: Promise<{ id: string }> };

/** DELETE /api/pos/held/:id: discard a held ticket. */
export const DELETE = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["pos"]);
  return discardHeld(actor, intParam((await params).id));
});
