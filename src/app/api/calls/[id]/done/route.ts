import type { NextRequest } from "next/server";
import { markCallDone } from "@/server/calls";
import { handle, intParam, staffActor } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/calls/:id/done  (staff) */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req);
  return markCallDone(actor, intParam((await params).id));
});
