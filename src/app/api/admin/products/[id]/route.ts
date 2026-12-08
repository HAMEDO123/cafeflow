import { deleteProduct, getAdminProduct, patchProduct, productInputSchema, productPatchSchema, saveProduct } from "@/server/admin-menu";
import { requireOwner } from "@/server/admin-auth";
import { handle, intParam, readJson } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/admin/products/:id  (owner) */
export const GET = handle(async (_req, { params }: Ctx) => {
  await requireOwner();
  return getAdminProduct(intParam((await params).id));
});

/** PUT /api/admin/products/:id {ProductInput}  (owner): full save (sizes/options diffed by id) */
export const PUT = handle(async (req, { params }: Ctx) => {
  await requireOwner();
  return saveProduct(intParam((await params).id), await readJson(req, productInputSchema));
});

/** PATCH /api/admin/products/:id {active?, featured?, price?}  (owner): quick edits */
export const PATCH = handle(async (req, { params }: Ctx) => {
  await requireOwner();
  await patchProduct(intParam((await params).id), await readJson(req, productPatchSchema));
  return { ok: true };
});

/** DELETE /api/admin/products/:id  (owner) */
export const DELETE = handle(async (_req, { params }: Ctx) => {
  await requireOwner();
  await deleteProduct(intParam((await params).id));
  return { ok: true };
});
