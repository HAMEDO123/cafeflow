import { addManualPunch, manualPunchSchema } from "@/server/hr";
import { handle, readJson, staffActor } from "@/server/http";

/** POST /api/hr/punches {employeeId, date, time, note}: a manual punch */
export const POST = handle(async (req) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  return addManualPunch(actor, await readJson(req, manualPunchSchema));
});
