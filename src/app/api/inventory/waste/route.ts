import type { NextRequest } from "next/server";
import { blindSession, handle, readJson, staffActor } from "@/server/http";
import { recordWaste } from "@/server/stock-ops";
import { siteFor, wasteSchema } from "@/server/stock-validation";

/** POST /api/inventory/waste {branchId?, itemId, qty, reason: expired|damaged|spilled|other, locationId?, batchId?, note?}  (any /stock role) */
export const POST = handle(async (req: NextRequest) => {
  const { actor, session } = await staffActor(req, ["stock", "admin"]);
  const body = await readJson(req, wasteSchema);
  const out = await recordWaste(actor, { ...body, branchId: siteFor(actor, body.branchId) });
  return blindSession(session) ? { ok: true } : out;
});
