import type { NextRequest } from "next/server";
import { listOpenCalls } from "@/server/calls";
import { branchFor, handle, staffSession } from "@/server/http";

/** GET /api/calls  (staff): open waiter/bill calls for the branch */
export const GET = handle(async (req: NextRequest) => {
  const session = await staffSession(req);
  return listOpenCalls(branchFor(session, req));
});
