import type { NextRequest } from "next/server";
import { handle, intParam, readJson, staffActor } from "@/server/http";
import { prepSchema, savePrep } from "@/server/stock-admin";

type Ctx = { params: Promise<{ id: string }> };

/** PUT /api/inventory/preps/:outputItemId {yieldQty, note?, lines:[{itemId, qty}]}: create or replace a prep recipe */
export const PUT = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin", "stock"]);
  return savePrep(actor, intParam((await params).id), await readJson(req, prepSchema));
});
