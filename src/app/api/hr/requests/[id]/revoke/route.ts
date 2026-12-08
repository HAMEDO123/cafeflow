import { revokeRequest, revokeSchema } from "@/server/hr-requests";
import { handle, intParam, readJson, staffActor } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/hr/requests/:id/revoke {note}: take back an approval */
export const POST = handle(async (req, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  return revokeRequest(actor, intParam((await params).id), (await readJson(req, revokeSchema)).note);
});
