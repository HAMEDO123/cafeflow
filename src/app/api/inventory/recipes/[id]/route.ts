import type { NextRequest } from "next/server";
import { handle, intParam, readJson, staffActor } from "@/server/http";
import { getRecipe, recipeSchema, saveRecipe } from "@/server/stock-admin";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/inventory/recipes/:productId: product, sizes, options, recipe lines and option effects */
export const GET = handle(async (req: NextRequest, { params }: Ctx) => {
  await staffActor(req, ["admin"], ["owner"]);
  return getRecipe(intParam((await params).id));
});

/** PUT /api/inventory/recipes/:productId {lines:[{sizeId|null, itemId, qty}]}: replaces the recipe and re-checks availability */
export const PUT = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin", "stock"]);
  return saveRecipe(actor, intParam((await params).id), await readJson(req, recipeSchema));
});
