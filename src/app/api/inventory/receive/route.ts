import type { NextRequest } from "next/server";
import { blindSession, handle, readJson, staffActor } from "@/server/http";
import { receiveStock } from "@/server/stock-ops";
import { receiveSchema, siteFor } from "@/server/stock-validation";

/** POST /api/inventory/receive {branchId?, supplierId?, invoiceNo?, note?, lines:[{itemId, locationId?, qty (purchase units), unitPrice (fils per purchase unit), expiresOn?}]} */
export const POST = handle(async (req: NextRequest) => {
  const { actor, session } = await staffActor(req, ["stock", "admin"]);
  const body = await readJson(req, receiveSchema);
  const out = await receiveStock(actor, { ...body, branchId: siteFor(actor, body.branchId) });
  return blindSession(session) ? { ok: true } : out;
});
