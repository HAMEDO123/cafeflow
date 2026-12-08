import type { NextRequest } from "next/server";
import { handle, intParam, readJson, staffActor } from "@/server/http";
import { setSiteAutoHide } from "@/server/stock-ops";
import { siteSchema } from "@/server/stock-validation";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH /api/inventory/sites/:branchId {autoHide}: turn auto-hide on/off for a branch (manager, owner) */
export const PATCH = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin", "stock"]);
  const { autoHide } = await readJson(req, siteSchema);
  return setSiteAutoHide(actor, intParam((await params).id), autoHide);
});
