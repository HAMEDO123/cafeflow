import { createShift, shiftSchema } from "@/server/hr";
import { handle, readJson, staffActor } from "@/server/http";

/** POST /api/hr/shifts {branchId, name, startMin, endMin} */
export const POST = handle(async (req) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  return createShift(actor, await readJson(req, shiftSchema));
});
