import { createEmployee, employeeSchema } from "@/server/hr";
import { handle, readJson, staffActor } from "@/server/http";

/** POST /api/hr/employees {name, branchId, jobTitle?, phone?} */
export const POST = handle(async (req) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  return createEmployee(actor, await readJson(req, employeeSchema));
});
