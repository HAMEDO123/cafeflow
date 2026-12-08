import type { NextRequest } from "next/server";
import { handle, readJson, staffActor } from "@/server/http";
import { logTemperature } from "@/server/stock-ops";
import { tempSchema } from "@/server/stock-validation";

/** POST /api/inventory/temps {locationId, temp}: a manual reading; out of range opens an alert (branch staff and baristas; not the owner) */
export const POST = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["bar", "stock", "admin"]);
  return logTemperature(actor, await readJson(req, tempSchema));
});
