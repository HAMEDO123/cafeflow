import { importPunches, importSchema } from "@/server/attendance-device";
import { handle, readJson, staffActor } from "@/server/http";

/** POST /api/hr/import {deviceId, text}  (owner): punches exported from a device to USB */
export const POST = handle(async (req) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  return importPunches(actor, await readJson(req, importSchema));
});
