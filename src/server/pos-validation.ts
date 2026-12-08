import { z } from "zod";
import { lineSchema } from "./validation";

/** Request bodies for /api/pos/* (POS agent). */

const id = z.number().int().positive();
const rule = z.object({ kind: z.enum(["amount", "percent"]), value: z.number().positive().max(10_000_000) });

export const approveSchema = z.object({ pin: z.string().regex(/^\d{4,6}$/), action: z.enum(["discount", "refund", "void"]) });

export const discountsSchema = z.object({
  lines: z.array(rule.extend({ itemId: id.optional(), newIndex: z.number().int().min(0).max(99).optional() })).max(100),
  order: rule.nullable(),
});

export const checkoutSchema = z.object({
  orderId: z.string().uuid().optional(),
  type: z.enum(["dine_in", "takeaway", "drive_thru", "delivery"]),
  tableId: id.nullable().optional(),
  /** A delivery-app order: which app and its order number. */
  deliveryApp: z.enum(["talabat", "careem"]).nullable().optional(),
  externalRef: z.string().trim().min(1).max(30).nullable().optional(),
  items: z.array(lineSchema).max(100),
  note: z.string().max(300).nullable().optional(),
  discounts: discountsSchema.optional(),
  approval: z.string().max(2000).nullable().optional(),
  branchId: id.optional(),
  /** Same id = same request sent again (slow network): answered once. */
  requestId: z.string().uuid().optional(),
});

export const orderDiscountSchema = z.object({
  lines: z.array(rule.extend({ itemId: id })).max(100),
  order: rule.nullable(),
  approval: z.string().max(2000).nullable().optional(),
});

export const posRefundSchema = z
  .object({
    itemIds: z.array(id).max(200).optional(),
    amount: z.number().int().positive().optional(),
    paymentId: id.optional(),
    reason: z.string().max(200).nullable().optional(),
    approval: z.string().max(2000).nullable().optional(),
    requestId: z.string().uuid().optional(),
  })
  .refine((b) => (b.itemIds?.length ?? 0) > 0 || b.amount !== undefined, { message: "itemIds or amount" });

export const holdSchema = z.object({
  label: z.string().max(80),
  payload: z.record(z.string(), z.unknown()),
  total: z.number().int().min(0),
  itemsCount: z.number().int().min(0),
});
