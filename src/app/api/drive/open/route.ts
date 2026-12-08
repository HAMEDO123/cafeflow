import type { NextRequest } from "next/server";
import { driveOpenSchema, setDriveOpen } from "@/server/drive";
import { handle, readJson, staffActor } from "@/server/http";

/** POST /api/drive/open {open}  (cashier/manager/owner): take drive-thru orders, or stop */
export const POST = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["pos"]);
  return setDriveOpen(actor, (await readJson(req, driveOpenSchema)).open);
});
