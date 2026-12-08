import type { NextRequest } from "next/server";
import { handle, readJson, staffActor } from "@/server/http";
import { listStockItems, saveStockItem, stockItemSchema } from "@/server/stock-admin";

/** GET /api/inventory/stock-items */
export const GET = handle(async (req: NextRequest) => {
  await staffActor(req, ["admin"]);
  return listStockItems();
});

/** POST /api/inventory/stock-items {nameAr, nameEn, category, baseUnit, purchaseUnitAr/En, purchaseFactor, costMf, shelfLifeDays, isPrepared, track, active} */
export const POST = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["admin", "stock"]);
  return saveStockItem(actor, null, await readJson(req, stockItemSchema));
});
