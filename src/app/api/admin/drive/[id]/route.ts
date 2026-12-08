import type { NextRequest } from "next/server";
import { drivePatchSchema, updateDrive } from "@/server/drive";
import { handle, intParam, readJson, staffActor } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH /api/admin/drive/:branchId {active?, open?, regenerateToken?}  (owner) */
export const PATCH = handle(async (req: NextRequest, { params }: Ctx) => {
  await staffActor(req, ["admin"], ["owner"]);
  const row = await updateDrive(intParam((await params).id, "branch"), await readJson(req, drivePatchSchema));
  return { id: row.id, active: row.driveActive, open: row.driveOpen, token: row.driveToken };
});
