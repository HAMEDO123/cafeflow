import type { NextRequest } from "next/server";
import { handle, readJson, staffActor } from "@/server/http";
import { placeStockOrder, stockOrderSchema } from "@/server/stock-orders";

/** POST /api/stock-orders {lines: [{itemId, qty}], note?}  (a branch manager): order from the central bakery */
export const POST = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["admin"], ["manager"]);
  return placeStockOrder(actor, await readJson(req, stockOrderSchema));
});
