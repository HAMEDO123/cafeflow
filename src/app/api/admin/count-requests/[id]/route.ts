import { requireOwner } from "@/server/admin-auth";
import { cancelCountRequest } from "@/server/count-requests";
import { handle, intParam } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** DELETE /api/admin/count-requests/:id  (owner cancels an open request) */
export const DELETE = handle(async (_req, { params }: Ctx) => {
  const { actor } = await requireOwner();
  return cancelCountRequest(actor, intParam((await params).id));
});
