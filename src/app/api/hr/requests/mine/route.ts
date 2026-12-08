import { markSeen, myRequests } from "@/server/hr-requests";
import { handle, staffActor } from "@/server/http";

/** GET /api/hr/requests/mine: the signed-in person's own requests */
export const GET = handle(async (req) => {
  const { actor } = await staffActor(req, ["pos", "waiter", "bar", "stock", "manager"]);
  return myRequests(actor);
});

/** POST /api/hr/requests/mine: they have seen the decisions */
export const POST = handle(async (req) => {
  const { actor } = await staffActor(req, ["pos", "waiter", "bar", "stock", "manager"]);
  return markSeen(actor);
});
