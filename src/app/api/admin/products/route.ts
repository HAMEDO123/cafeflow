import { productInputSchema, saveProduct } from "@/server/admin-menu";
import { requireOwner } from "@/server/admin-auth";
import { handle, readJson } from "@/server/http";

/** POST /api/admin/products {ProductInput}  (owner): creates a product with sizes/options */
export const POST = handle(async (req) => {
  await requireOwner();
  return saveProduct(null, await readJson(req, productInputSchema));
});
