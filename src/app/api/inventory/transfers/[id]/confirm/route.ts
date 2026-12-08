import type { NextRequest } from "next/server";
import { handle, intParam, readJson, staffActor } from "@/server/http";
import { confirmTransferReceipt } from "@/server/stock-ops";
import { receiveTransferSchema } from "@/server/stock-validation";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/inventory/transfers/:id/confirm {lines?:[{lineId, qtyReceived}], note?}  (the receiving branch's manager): checks a counted-in shipment */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["manager"]);
  return confirmTransferReceipt(actor, intParam((await params).id), await readJson(req, receiveTransferSchema));
});
