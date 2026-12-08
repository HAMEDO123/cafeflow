import type { NextRequest } from "next/server";
import { handle, readJson, staffActor } from "@/server/http";
import { getOpenShift, openShift, shiftSummary } from "@/server/shifts";
import { openShiftSchema } from "@/server/validation";

/** GET /api/shifts  (cashier/manager/owner): {shift, summary} for my open shift, or {shift: null} */
export const GET = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["pos", "admin"]);
  const shift = await getOpenShift(actor.staffId);
  return shift ? { shift, summary: await shiftSummary(shift.id) } : { shift: null };
});

/** POST /api/shifts {openingCash}: opens my shift */
export const POST = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["pos", "admin"]);
  return openShift(actor, await readJson(req, openShiftSchema));
});
