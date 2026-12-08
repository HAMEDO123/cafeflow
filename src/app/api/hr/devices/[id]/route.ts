import { devicePatchSchema, updateDevice } from "@/server/hr";
import { handle, intParam, readJson, staffActor } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH /api/hr/devices/:id  (owner) */
export const PATCH = handle(async (req, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  return updateDevice(actor, intParam((await params).id), await readJson(req, devicePatchSchema));
});
