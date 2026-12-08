import type { NextRequest } from "next/server";
import { handle, intParam, readJson, staffActor } from "@/server/http";
import { saveSupplier, supplierSchema } from "@/server/stock-admin";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH /api/inventory/suppliers/:id {name, phone?, notes?, active?, itemIds?} */
export const PATCH = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin", "stock"]);
  return { id: await saveSupplier(actor, intParam((await params).id), await readJson(req, supplierSchema)) };
});
