import { linkDeviceUser, linkSchema } from "@/server/hr";
import { handle, readJson, staffActor } from "@/server/http";

/** POST /api/hr/link {deviceId, code, employeeId|null, createName?} */
export const POST = handle(async (req) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  return linkDeviceUser(actor, await readJson(req, linkSchema));
});
