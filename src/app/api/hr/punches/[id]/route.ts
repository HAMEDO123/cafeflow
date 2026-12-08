import { voidPunch, voidSchema } from "@/server/hr";
import { handle, intParam, readJson, staffActor } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** DELETE /api/hr/punches/:id {note}: takes a punch out of the calculation */
export const DELETE = handle(async (req, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  return voidPunch(actor, intParam((await params).id), (await readJson(req, voidSchema)).note);
});
