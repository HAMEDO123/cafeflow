import type { NextRequest } from "next/server";
import { handle, intParam, readJson, staffActor } from "@/server/http";
import { rejectCount } from "@/server/stock-ops";
import { reviewSchema } from "@/server/stock-validation";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/inventory/counts/:id/reject {note?}  (manager, owner; no stock change) */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["stock", "admin"]);
  const { note } = await readJson(req, reviewSchema);
  return rejectCount(actor, intParam((await params).id), note);
});
