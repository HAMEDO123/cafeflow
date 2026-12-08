import { syncDevice } from "@/server/hr";
import { handle, intParam, staffActor } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/hr/devices/:id/sync  (owner): fetch users and recent punches again */
export const POST = handle(async (req, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  return syncDevice(actor, intParam((await params).id));
});
