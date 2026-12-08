import type { NextRequest } from "next/server";
import { handle, intParam, readJson, staffActor } from "@/server/http";
import { closeShift } from "@/server/shifts";
import { closeShiftSchema } from "@/server/validation";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/shifts/:id/close {countedCash, note?} */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["pos", "admin"]);
  const body = await readJson(req, closeShiftSchema);
  return closeShift(actor, { shiftId: intParam((await params).id), ...body });
});
