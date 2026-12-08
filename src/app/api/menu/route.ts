import type { NextRequest } from "next/server";
import { handle } from "@/server/http";
import { getDefaultBranch, getMenu, getStoreBranch } from "@/server/menu";

/** GET /api/menu?branch=<slug|id>&all=1  (public) */
export const GET = handle(async (req: NextRequest) => {
  const q = req.nextUrl.searchParams.get("branch");
  const branch = !q ? await getDefaultBranch() : await getStoreBranch(q);
  return getMenu({ branchId: branch.id, includeUnavailable: req.nextUrl.searchParams.get("all") === "1" });
});
