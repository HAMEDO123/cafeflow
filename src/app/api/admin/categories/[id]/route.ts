import { categoryPatchSchema, deleteCategory, updateCategory } from "@/server/admin-menu";
import { requireOwner } from "@/server/admin-auth";
import { handle, intParam, readJson } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH /api/admin/categories/:id {nameAr?, nameEn?, active?}  (owner) */
export const PATCH = handle(async (req, { params }: Ctx) => {
  await requireOwner();
  return updateCategory(intParam((await params).id), await readJson(req, categoryPatchSchema));
});

/** DELETE /api/admin/categories/:id  (owner): only when empty (category_not_empty) */
export const DELETE = handle(async (_req, { params }: Ctx) => {
  await requireOwner();
  await deleteCategory(intParam((await params).id));
  return { ok: true };
});
