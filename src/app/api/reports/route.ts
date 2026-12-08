import type { NextRequest } from "next/server";
import { z } from "zod";
import { MANAGER_ROLES } from "@/server/actor";
import { handle, readQuery, staffSession } from "@/server/http";
import { salesReport } from "@/server/reports";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const query = z.object({ from: date.optional(), to: date.optional(), branch: z.coerce.number().int().positive().optional() });

/** GET /api/reports?from=YYYY-MM-DD&to=YYYY-MM-DD&branch=<id>  (owner/manager) */
export const GET = handle(async (req: NextRequest) => {
  const session = await staffSession(req, ["admin", "pos"], MANAGER_ROLES);
  const q = readQuery(req, query);
  // Branch-bound sessions only see their branch; all-branch sessions may filter or see all.
  const branchId = session.branchId ?? q.branch ?? null;
  return salesReport({ branchId, from: q.from, to: q.to });
});
