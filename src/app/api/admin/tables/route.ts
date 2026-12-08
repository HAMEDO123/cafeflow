import type { NextRequest } from "next/server";
import { createTables, listTablesForAdmin, tableCreateSchema } from "@/server/admin-tables";
import { requireOwner } from "@/server/admin-auth";
import { handle, intParam, readJson } from "@/server/http";

/** GET /api/admin/tables?branch=<id>  (owner): all tables of a branch, inactive included */
export const GET = handle(async (req: NextRequest) => {
  await requireOwner();
  return listTablesForAdmin(intParam(req.nextUrl.searchParams.get("branch") ?? "", "branch"));
});

/** POST /api/admin/tables {branchId, labels[]}  (owner) */
export const POST = handle(async (req) => {
  await requireOwner();
  return createTables(await readJson(req, tableCreateSchema));
});
