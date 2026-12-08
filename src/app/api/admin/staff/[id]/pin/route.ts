import { resetPinSchema, resetStaffPin } from "@/server/admin-staff";
import { requireOwner } from "@/server/admin-auth";
import { renewSession } from "@/server/auth";
import { handle, intParam, readJson } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/admin/staff/:id/pin {pin}  (owner): sets a new 4-digit PIN */
export const POST = handle(async (req, { params }: Ctx) => {
  const { session } = await requireOwner();
  const id = intParam((await params).id);
  const out = await resetStaffPin(id, (await readJson(req, resetPinSchema)).pin);
  if (id === session.staffId) await renewSession(session);
  return out;
});
