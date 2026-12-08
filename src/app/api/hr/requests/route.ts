import { createRequest, requestSchema } from "@/server/hr-requests";
import { handle, readJson, staffActor } from "@/server/http";
import { once } from "@/server/once";

/** POST /api/hr/requests: ask for a leave or a departure (staff portals and the manager's) */
export const POST = handle(async (req) => {
  const { actor } = await staffActor(req, ["pos", "waiter", "bar", "stock", "manager"]);
  const input = await readJson(req, requestSchema);
  return once(`hr-request:${actor.staffId}`, input.requestId, () => createRequest(actor, input));
});
