import { cancelRequest } from "@/server/hr-requests";
import { handle, intParam, staffActor } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** DELETE /api/hr/requests/:id: take back one's own request while it waits */
export const DELETE = handle(async (req, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["pos", "waiter", "bar", "stock", "manager"]);
  return cancelRequest(actor, intParam((await params).id));
});
