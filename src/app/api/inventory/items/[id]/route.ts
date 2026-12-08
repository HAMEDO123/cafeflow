import type { NextRequest } from "next/server";
import { notFound } from "@/server/errors";
import { handle, intParam, staffActor } from "@/server/http";
import { itemDetail } from "@/server/stock-reports";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/inventory/items/:id[?branch=<id>|all]: the item drawer (by location, 7-day usage, movements) */
export const GET = handle(async (req: NextRequest, { params }: Ctx) => {
  const { session } = await staffActor(req, ["admin"]);
  const q = req.nextUrl.searchParams.get("branch");
  const branchId = session.branchId ?? (q && q !== "all" ? intParam(q, "branch") : null);
  const detail = await itemDetail(intParam((await params).id), branchId);
  if (!detail) throw notFound("stock_item");
  return detail;
});
