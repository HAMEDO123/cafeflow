import type { NextRequest } from "next/server";
import { handle, readJson, staffActor } from "@/server/http";
import { listSuppliers, saveSupplier, supplierSchema } from "@/server/stock-admin";

/** GET /api/inventory/suppliers */
export const GET = handle(async (req: NextRequest) => {
  await staffActor(req, ["admin"], ["owner"]);
  return listSuppliers();
});

/** POST /api/inventory/suppliers {name, phone?, notes?, active?, itemIds?} */
export const POST = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["admin", "stock"]);
  return { id: await saveSupplier(actor, null, await readJson(req, supplierSchema)) };
});
