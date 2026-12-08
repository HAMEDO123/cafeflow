import { reorderCategories, reorderSchema } from "@/server/admin-menu";
import { requireOwner } from "@/server/admin-auth";
import { handle, readJson } from "@/server/http";

/** PUT /api/admin/categories/reorder {ids}  (owner): sort = position */
export const PUT = handle(async (req) => {
  await requireOwner();
  await reorderCategories((await readJson(req, reorderSchema)).ids);
  return { ok: true };
});
