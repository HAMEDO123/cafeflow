import { createDevice, deviceSchema } from "@/server/hr";
import { handle, readJson, staffActor } from "@/server/http";

/** POST /api/hr/devices {serial, name?, branchId}  (owner) */
export const POST = handle(async (req) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  return createDevice(actor, await readJson(req, deviceSchema));
});
