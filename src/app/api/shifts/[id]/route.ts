import type { NextRequest } from "next/server";
import { assertBranch } from "@/server/actor";
import { handle, intParam, staffActor } from "@/server/http";
import { shiftSummary } from "@/server/shifts";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/shifts/:id: shift summary (totals by method, expected cash) */
export const GET = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["pos", "admin"]);
  const summary = await shiftSummary(intParam((await params).id));
  assertBranch(actor, summary.shift.branchId);
  return summary;
});
