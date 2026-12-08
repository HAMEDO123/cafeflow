import type { NextRequest } from "next/server";
import { blindSession, handle, intParam, readJson, staffActor } from "@/server/http";
import { receiveTransfer } from "@/server/stock-ops";
import { receiveTransferSchema } from "@/server/stock-validation";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/inventory/transfers/:id/receive {lines?:[{lineId, qtyReceived, locationId?}], note?}  (receiving site) */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor, session } = await staffActor(req, ["stock", "admin"]);
  const out = await receiveTransfer(actor, intParam((await params).id), { ...(await readJson(req, receiveTransferSchema)), complete: blindSession(session) });
  return blindSession(session) ? { ok: true } : out;
});
