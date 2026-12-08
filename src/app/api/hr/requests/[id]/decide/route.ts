import { decideRequest, decideSchema } from "@/server/hr-requests";
import { handle, intParam, readJson, staffActor } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/hr/requests/:id/decide {approve, note?, employeeId? | createEmployee?} */
export const POST = handle(async (req, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  return decideRequest(actor, intParam((await params).id), await readJson(req, decideSchema));
});
