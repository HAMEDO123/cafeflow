import type { NextRequest } from "next/server";
import { pickupPatchSchema, updatePickup } from "@/server/drive";
import { handle, intParam, readJson, staffActor } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH /api/admin/pickup/:branchId {active?, regenerateToken?}  (owner): ordering ahead on/off, or a new link */
export const PATCH = handle(async (req: NextRequest, { params }: Ctx) => {
  await staffActor(req, ["admin"], ["owner"]);
  const row = await updatePickup(intParam((await params).id, "branch"), await readJson(req, pickupPatchSchema));
  return { id: row.id, active: row.pickupActive, token: row.pickupToken };
});
