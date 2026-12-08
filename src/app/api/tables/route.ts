import type { NextRequest } from "next/server";
import { branchFor, handle, staffSession } from "@/server/http";
import { listTablesWithStatus } from "@/server/tables";

/** GET /api/tables  (staff): live board of tables with open order, pending rounds and open calls */
export const GET = handle(async (req: NextRequest) => {
  const session = await staffSession(req);
  return listTablesWithStatus(branchFor(session, req));
});
