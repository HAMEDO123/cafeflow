import { requireOwner } from "@/server/admin-auth";
import { countRequestSchema, createCountRequest } from "@/server/count-requests";
import { handle, readJson } from "@/server/http";

/** POST /api/admin/count-requests {branchId, locationId?, note?}  (owner asks a branch to count) */
export const POST = handle(async (req) => {
  const { actor } = await requireOwner();
  return createCountRequest(actor, await readJson(req, countRequestSchema));
});
