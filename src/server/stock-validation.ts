import { z } from "zod";
import type { Actor } from "./actor";
import { invalid } from "./errors";

/** Request bodies for /api/inventory/*. */

const id = z.number().int().positive();
const qty = z.number().finite().positive().max(10_000_000);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const note = z.string().trim().max(300).nullable().optional();

export const receiveSchema = z.object({
  branchId: id.optional(),
  supplierId: id.nullable().optional(),
  invoiceNo: z.string().trim().max(60).nullable().optional(),
  purchaseOrderId: id.nullable().optional(),
  note,
  lines: z
    .array(z.object({ itemId: id, locationId: id.nullable().optional(), qty, unitPrice: z.number().int().nonnegative().max(100_000_000), expiresOn: day.nullable().optional() }))
    .min(1)
    .max(100),
});

export const transferSchema = z.object({
  fromBranchId: id.optional(),
  toBranchId: id,
  note,
  /** locationId: the source location to take from first (FIFO), optional. */
  lines: z.array(z.object({ itemId: id, qty, locationId: id.nullable().optional() })).min(1).max(100),
  /** Who drives it to the branch (the bakery's sends). */
  driver: z.object({ name: z.string().trim().min(1).max(60), plate: z.string().trim().min(1).max(20), phone: z.string().trim().min(6).max(20) }).optional(),
  /** The branch requests this sends (the bakery's Requests screen); without it, all of that branch's open ones. */
  orderIds: z.array(id).max(20).optional(),
});

export const receiveTransferSchema = z.object({
  lines: z.array(z.object({ lineId: id, qtyReceived: z.number().finite().nonnegative().max(10_000_000), locationId: id.nullable().optional() })).max(100).optional(),
  note,
});

export const wasteSchema = z.object({
  branchId: id.optional(),
  itemId: id,
  qty,
  reason: z.enum(["expired", "damaged", "spilled", "other"]),
  locationId: id.nullable().optional(),
  batchId: id.nullable().optional(),
  note,
});

export const moveSchema = z.object({ batchId: id, toLocationId: id, qty: qty.nullable().optional() });

export const produceSchema = z.object({
  branchId: id.optional(),
  itemId: id,
  qty,
  expiresOn: day.nullable().optional(),
  locationId: id.nullable().optional(),
  note,
  /** Required (true) to produce an item that has no production recipe: nothing is deducted. */
  withoutRecipe: z.boolean().optional(),
});

export const countSchema = z.object({
  branchId: id.optional(),
  locationId: id,
  blind: z.boolean().optional(),
  note,
  lines: z.array(z.object({ itemId: id, counted: z.number().finite().nonnegative().max(10_000_000) })).min(1).max(300),
});

export const reviewSchema = z.object({ note });
export const tempSchema = z.object({ locationId: id, temp: z.number().finite().min(-40).max(60) });
export const resolveSchema = z.object({ note: z.string().trim().min(1).max(300) });
export const siteSchema = z.object({ autoHide: z.boolean() });
export const itemSiteSchema = z.object({ branchId: id, par: z.number().finite().nonnegative().max(10_000_000), defaultLocationId: id.nullable().optional() });
export const itemLocationSchema = z.object({ branchId: id, locationId: id.nullable() });
export const copySchema = z.object({ fromSizeId: id, toSizeId: id, factor: z.number().positive().max(10) });

/** The site an operation runs at: the session's branch, or the body's branchId for all-branch (owner) sessions. */
export function siteFor(actor: Actor, given?: number | null): number {
  const branchId = actor.branchId ?? given;
  if (!branchId) throw invalid("branch_required", "Choose a site");
  return branchId;
}
