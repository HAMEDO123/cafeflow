import { createStaff, listStaff, staffCreateSchema } from "@/server/admin-staff";
import { requireOwner } from "@/server/admin-auth";
import { handle, readJson } from "@/server/http";

/** GET /api/admin/staff  (owner) */
export const GET = handle(async () => {
  await requireOwner();
  return listStaff();
});

/** POST /api/admin/staff {name, role, branchId, active?, pin?, email?, password?}  (owner) */
export const POST = handle(async (req) => {
  await requireOwner();
  return createStaff(await readJson(req, staffCreateSchema));
});
