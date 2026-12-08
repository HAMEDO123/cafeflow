import { deleteTable, tablePatchSchema, updateTable } from "@/server/admin-tables";
import { requireOwner } from "@/server/admin-auth";
import { handle, intParam, readJson } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH /api/admin/tables/:id {label?, active?, regenerateToken?}  (owner) */
export const PATCH = handle(async (req, { params }: Ctx) => {
  await requireOwner();
  return updateTable(intParam((await params).id), await readJson(req, tablePatchSchema));
});

/** DELETE /api/admin/tables/:id  (owner): only tables without orders (table_in_use) */
export const DELETE = handle(async (_req, { params }: Ctx) => {
  await requireOwner();
  await deleteTable(intParam((await params).id));
  return { ok: true };
});
