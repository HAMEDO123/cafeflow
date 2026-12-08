import type { NextRequest } from "next/server";
import { z } from "zod";
import { assertRole } from "@/server/actor";
import { handle, readJson, staffActor } from "@/server/http";
import { runReconcileOnce } from "@/server/stock-jobs";
import { APPROVER_ROLES } from "@/server/stock-ops";

const body = z.object({ branchId: z.number().int().positive().nullable().optional(), days: z.number().int().min(1).max(14).optional() });

/**
 * POST /api/inventory/reconcile {branchId?, days?}  (owner, manager)
 * Re-checks accepted order items that missed their sale deduction and deducts them now.
 * Returns {fixed, skipped, at}; skipped = another run was already in progress.
 */
export const POST = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["admin"]);
  assertRole(actor, APPROVER_ROLES);
  const input = await readJson(req, body);
  return runReconcileOnce({ branchId: actor.branchId ?? input.branchId ?? undefined, days: input.days });
});
