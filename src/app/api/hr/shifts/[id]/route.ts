import { shiftPatchSchema, updateShift } from "@/server/hr";
import { handle, intParam, readJson, staffActor } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH /api/hr/shifts/:id */
export const PATCH = handle(async (req, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  return updateShift(actor, intParam((await params).id), await readJson(req, shiftPatchSchema));
});
