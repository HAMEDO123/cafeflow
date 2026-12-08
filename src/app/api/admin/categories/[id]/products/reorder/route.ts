import { reorderProducts, reorderSchema } from "@/server/admin-menu";
import { requireOwner } from "@/server/admin-auth";
import { handle, intParam, readJson } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** PUT /api/admin/categories/:id/products/reorder {ids}  (owner) */
export const PUT = handle(async (req, { params }: Ctx) => {
  await requireOwner();
  await reorderProducts(intParam((await params).id), (await readJson(req, reorderSchema)).ids);
  return { ok: true };
});
