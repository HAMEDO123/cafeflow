import type { NextRequest } from "next/server";
import { handle, intParam, readJson, staffActor } from "@/server/http";
import { saveStockItem, stockItemSchema } from "@/server/stock-admin";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH /api/inventory/stock-items/:id (same body as POST) */
export const PATCH = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin", "stock"]);
  return saveStockItem(actor, intParam((await params).id), await readJson(req, stockItemSchema));
});
