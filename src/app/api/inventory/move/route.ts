import type { NextRequest } from "next/server";
import { handle, readJson, staffActor } from "@/server/http";
import { moveBatch } from "@/server/stock-ops";
import { moveSchema } from "@/server/stock-validation";

/** POST /api/inventory/move {batchId, toLocationId, qty?}: move a batch to another location at the same site */
export const POST = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["admin"]);
  return moveBatch(actor, await readJson(req, moveSchema));
});
