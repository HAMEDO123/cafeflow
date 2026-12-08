import type { NextRequest } from "next/server";
import { handle, intParam, readJson, staffActor } from "@/server/http";
import { copyRecipeSize } from "@/server/stock-admin";
import { copySchema } from "@/server/stock-validation";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/inventory/recipes/:productId/copy {fromSizeId, toSizeId, factor}: copy a size's lines to another size, scaled */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin", "stock"]);
  return copyRecipeSize(actor, intParam((await params).id), await readJson(req, copySchema));
});
