import { pendingRequests } from "@/server/hr-requests";
import { handle, staffActor } from "@/server/http";

/** GET /api/hr/requests/pending: how many wait for this manager / the owner */
export const GET = handle(async (req) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  return { n: await pendingRequests(actor) };
});
