import type { NextRequest } from "next/server";
import { handle, intParam, readJson, staffActor } from "@/server/http";
import { approveCount } from "@/server/stock-ops";
import { reviewSchema } from "@/server/stock-validation";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/inventory/counts/:id/approve {note?}  (manager, owner; posts count_adjust movements) */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["stock", "admin"]);
  const { note } = await readJson(req, reviewSchema);
  return approveCount(actor, intParam((await params).id), note);
});
