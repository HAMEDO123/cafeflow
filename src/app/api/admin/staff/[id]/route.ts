import { staffPatchSchema, updateStaff } from "@/server/admin-staff";
import { requireOwner } from "@/server/admin-auth";
import { renewSession } from "@/server/auth";
import { handle, intParam, readJson } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH /api/admin/staff/:id {name?, role?, branchId?, portals?, active?, email?, password?}  (owner) */
export const PATCH = handle(async (req, { params }: Ctx) => {
  const { session } = await requireOwner();
  const id = intParam((await params).id);
  const out = await updateStaff(id, await readJson(req, staffPatchSchema), session.staffId);
  if (id === session.staffId) await renewSession(session);
  return out;
});
