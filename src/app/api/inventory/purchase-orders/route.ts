import type { NextRequest } from "next/server";
import { handle, readJson, staffActor } from "@/server/http";
import { placePurchaseOrder, purchaseOrderSchema } from "@/server/purchase-orders";

/** POST /api/inventory/purchase-orders {supplierId, note?, lines: [{itemId, qty (purchase units), unitPrice?}]}  (a branch manager): order from a supplier */
export const POST = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["admin"], ["manager"]);
  return placePurchaseOrder(actor, await readJson(req, purchaseOrderSchema));
});
