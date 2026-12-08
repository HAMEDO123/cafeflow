import type { NextRequest } from "next/server";
import { z } from "zod";
import { handle, readJson, staffActor } from "@/server/http";
import { setStockLevel } from "@/server/stock-ops";

const levelSchema = z.object({ itemId: z.number().int().positive(), qty: z.number().min(0).max(10_000_000) });

/** POST /api/inventory/level {itemId, qty}  (the central bakery's stock keeper): how much is on hand now */
export const POST = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["stock"], ["kitchen"]);
  return setStockLevel(actor, await readJson(req, levelSchema));
});
