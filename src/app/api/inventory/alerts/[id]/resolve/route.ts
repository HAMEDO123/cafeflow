import type { NextRequest } from "next/server";
import { handle, intParam, readJson, staffActor } from "@/server/http";
import { resolveTempAlert } from "@/server/stock-ops";
import { resolveSchema } from "@/server/stock-validation";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/inventory/alerts/:id/resolve {note}  (manager, owner) */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["stock", "admin"]);
  const { note } = await readJson(req, resolveSchema);
  return resolveTempAlert(actor, intParam((await params).id), note);
});
