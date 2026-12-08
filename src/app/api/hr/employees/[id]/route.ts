import { employeePatchSchema, updateEmployee } from "@/server/hr";
import { handle, intParam, readJson, staffActor } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH /api/hr/employees/:id */
export const PATCH = handle(async (req, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  return updateEmployee(actor, intParam((await params).id), await readJson(req, employeePatchSchema));
});
