import { categoryInputSchema, createCategory } from "@/server/admin-menu";
import { requireOwner } from "@/server/admin-auth";
import { handle, readJson } from "@/server/http";

/** POST /api/admin/categories {nameAr, nameEn, active?}  (owner) */
export const POST = handle(async (req) => {
  await requireOwner();
  return createCategory(await readJson(req, categoryInputSchema));
});
