import type { NextRequest } from "next/server";
import { blindSession, handle, readJson, staffActor } from "@/server/http";
import { produce } from "@/server/stock-ops";
import { produceSchema, siteFor } from "@/server/stock-validation";

/** POST /api/inventory/production {branchId?, itemId, qty, expiresOn?, locationId?, note?}  (kitchen, manager, owner) */
export const POST = handle(async (req: NextRequest) => {
  const { actor, session } = await staffActor(req, ["stock", "admin"]);
  const body = await readJson(req, produceSchema);
  const out = await produce(actor, { ...body, branchId: siteFor(actor, body.branchId) });
  return blindSession(session) ? { ok: true } : out;
});
