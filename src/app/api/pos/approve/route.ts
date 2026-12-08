import type { NextRequest } from "next/server";
import { handle, readJson, staffActor } from "@/server/http";
import { issueApproval } from "@/server/pos-approval";
import { approveSchema } from "@/server/pos-validation";
import { invalid } from "@/server/errors";

/** POST /api/pos/approve {pin, action}: manager PIN -> short-lived approval token (pos session). */
export const POST = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["pos"]);
  const body = await readJson(req, approveSchema);
  if (actor.branchId === null) throw invalid("branch_required");
  return issueApproval(body.pin, body.action, actor.branchId, actor.staffId);
});
