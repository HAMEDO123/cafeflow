import { rosterSchema, setRoster } from "@/server/hr";
import { handle, readJson, staffActor } from "@/server/http";

/** PUT /api/hr/roster {employeeId, date, kind, shiftId?} */
export const PUT = handle(async (req) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  return setRoster(actor, await readJson(req, rosterSchema));
});
