import { z } from "zod";

/** Request body schemas shared by route handlers and server actions. */

const id = z.number().int().positive();
const fils = z.number().int().nonnegative();

export const lineSchema = z.object({
  productId: id,
  sizeId: id.nullable().optional(),
  optionIds: z.array(id).max(50).optional(),
  qty: z.number().int().min(1).max(99),
  note: z.string().max(200).nullable().optional(),
  /** The unit price the client displayed; a mismatch is rejected with price_changed. */
  expectedUnitPrice: fils.optional(),
});

export const qrOrderSchema = z.object({
  guestName: z.string().max(40).nullable().optional(),
  items: z.array(lineSchema).min(1).max(100),
  note: z.string().max(300).nullable().optional(),
  /** Same id = same request sent again (slow network): answered once. */
  requestId: z.string().uuid().optional(),
});

export const driveOrderSchema = qrOrderSchema.extend({ carInfo: z.string().max(40).nullable().optional() });

/** Order ahead: the name the counter calls out is required. */
export const pickupOrderSchema = qrOrderSchema.extend({ guestName: z.string().trim().min(2).max(40) });

export const callSchema = z.object({ kind: z.enum(["waiter", "bill"]) });

export const posOrderSchema = z.object({
  type: z.enum(["dine_in", "takeaway"]),
  tableId: id.nullable().optional(),
  items: z.array(lineSchema).min(1).max(100),
  note: z.string().max(300).nullable().optional(),
  /** Only for all-branch sessions. */
  branchId: id.optional(),
});

export const addItemsSchema = z.object({ items: z.array(lineSchema).min(1).max(100) });

export const statusSchema = z.object({
  status: z.enum(["pending", "accepted", "ready", "served", "closed", "cancelled"]),
  /** a manager's approval token (POS), when a cashier cancels accepted items */
  approval: z.string().max(2000).nullable().optional(),
});

export const reasonSchema = z.object({ reason: z.string().max(200).nullable().optional() });
/** Voiding an item: a cashier sends a manager's approval token for accepted items. */
export const voidSchema = reasonSchema.extend({ approval: z.string().max(2000).nullable().optional() });

export const discountSchema = z.object({ discount: fils });

export const paySchema = z.object({
  method: z.enum(["cash", "card", "cliq", "app"]),
  amount: z.number().int().positive().optional(),
  tendered: fils.optional(),
  itemIds: z.array(id).max(200).optional(),
  close: z.boolean().optional(),
  /** Same id = same request sent again (slow network): answered once. */
  requestId: z.string().uuid().optional(),
});

export const refundSchema = z.object({
  itemIds: z.array(id).max(200).optional(),
  amount: z.number().int().positive().optional(),
  paymentId: id.optional(),
  reason: z.string().max(200).nullable().optional(),
});

export const ownerLoginSchema = z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) });

/** Sign in by picking a staff member (staffId) or by typing a name (the waiter app). */
export const staffLoginSchema = z.object({
  app: z.enum(["manager", "pos", "waiter", "bar", "stock", "bakery"]),
  name: z.string().trim().min(1).max(80),
  /** empty only while staff PINs are switched off (the server checks) */
  pin: z.string().regex(/^(\d{4,6})?$/),
  branchId: id.optional(),
});

export const openShiftSchema = z.object({ openingCash: fils, branchId: id.optional(), kind: z.enum(["counter", "drive"]).optional() });
export const closeShiftSchema = z.object({ countedCash: fils, note: z.string().max(300).nullable().optional() });

export type LineBody = z.infer<typeof lineSchema>;
