/**
 * Pure money math for orders: totals, tax, payment status, payment and refund planning.
 * No database access, so it is unit-tested directly (tests/order-math.test.ts).
 *
 * Model (all integer fils, tax included):
 *   subtotal     = sum(total) of non-void items
 *   total        = subtotal - discount        (discount is clamped to subtotal)
 *   tax          = round(total * rate / (100 + rate))
 *   paidTotal    = sum(payments.amount)       (gross collected)
 *   refundedTotal= sum(refunds.amount)
 *   net          = paidTotal - refundedTotal
 *   due          = max(0, total - net)
 * Refunding items voids them, so total and net drop together and the order stays "paid".
 */
import type { ItemStatus, PaymentMethod, PaymentStatus } from "@/db/schema";
import { extractTax } from "@/lib/money";
import { AppError } from "./errors";

export { extractTax };

export type MathItem = { id: number; total: number; status: ItemStatus; paid: boolean };
export type MathOrder = { total: number; paidTotal: number; refundedTotal: number };
export type MathPayment = { id: number; amount: number; refunded: number };

export class PaymentError extends AppError {
  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(code, 422, message, details);
    this.name = "PaymentError";
  }
}

/** `credit`: money handed back as a plain amount (not for items), so the order is worth that much less. */
export function computeTotals(items: Pick<MathItem, "total" | "status">[], discount: number, taxRate: number, credit = 0) {
  const subtotal = items.filter((i) => i.status !== "void").reduce((sum, i) => sum + i.total, 0);
  const appliedDiscount = Math.min(Math.max(0, Math.round(discount)), subtotal);
  const total = Math.max(0, subtotal - appliedDiscount - Math.max(0, credit));
  return { subtotal, discount: appliedDiscount, total, tax: extractTax(total, taxRate) };
}

export function netPaid(order: Pick<MathOrder, "paidTotal" | "refundedTotal">): number {
  return order.paidTotal - order.refundedTotal;
}

export function amountDue(order: MathOrder): number {
  return Math.max(0, order.total - netPaid(order));
}

/**
 * `refunded` = everything collected was given back and nothing more is owed: a finished order, or
 * one with nothing left on it. An open order that still has items to pay is unpaid.
 */
export function paymentStatusFor(order: MathOrder, finished = false): PaymentStatus {
  const net = netPaid(order);
  if (order.paidTotal > 0 && order.refundedTotal >= order.paidTotal && (finished || order.total === 0)) return "refunded";
  if (order.total === 0 && order.paidTotal === 0) return "unpaid";
  if (net <= 0) return "unpaid";
  if (net >= order.total) return "paid";
  return "partial";
}

export type PaymentInput = {
  method: PaymentMethod;
  /** Omit (with no itemIds) to pay everything that is due. */
  amount?: number;
  /** Cash only: what the customer handed over. Defaults to amount. */
  tendered?: number;
  /** Pay for specific items (split by item). Cannot be combined with amount. */
  itemIds?: number[];
};

export type PaymentPlan = {
  amount: number;
  tendered: number;
  change: number;
  itemIds: number[] | null;
  /** Items to flag paid=true after this payment. */
  markPaidItemIds: number[];
  statusAfter: PaymentStatus;
};

const isPositiveInt = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0;

export function planPayment(order: MathOrder, items: MathItem[], input: PaymentInput): PaymentPlan {
  const due = amountDue(order);
  if (due <= 0) throw new PaymentError("nothing_due", "Nothing left to pay");

  let amount: number;
  let itemIds: number[] | null = null;
  let markPaid: number[] = [];

  if (input.itemIds && input.itemIds.length > 0) {
    if (input.amount !== undefined) throw new PaymentError("amount_with_items", "Send either amount or itemIds, not both");
    if (new Set(input.itemIds).size !== input.itemIds.length) throw new PaymentError("duplicate_item", "The same item was sent twice");
    const byId = new Map(items.map((i) => [i.id, i]));
    let sum = 0;
    for (const id of input.itemIds) {
      const item = byId.get(id);
      if (!item) throw new PaymentError("item_not_in_order", "Item is not part of this order", { itemId: id });
      if (item.status === "void") throw new PaymentError("item_void", "Item was voided", { itemId: id });
      if (item.paid) throw new PaymentError("item_already_paid", "Item is already paid", { itemId: id });
      sum += item.total;
    }
    // Earlier amount-only payments or a discount can make the items worth more than what is due.
    amount = Math.min(sum, due);
    itemIds = [...input.itemIds];
    markPaid = itemIds;
  } else {
    amount = input.amount ?? due;
    if (!isPositiveInt(amount)) throw new PaymentError("invalid_amount", "Amount must be a positive whole number of fils");
    if (amount > due) throw new PaymentError("overpayment", "Amount is more than what is due", { due, amount });
  }

  let tendered = amount;
  let change = 0;
  if (input.method === "cash") {
    if (input.tendered !== undefined) {
      if (!Number.isInteger(input.tendered) || input.tendered < amount) {
        throw new PaymentError("insufficient_tendered", "Cash given is less than the amount", { amount, tendered: input.tendered });
      }
      tendered = input.tendered;
      change = tendered - amount;
    }
  } else if (input.tendered !== undefined && input.tendered !== amount) {
    throw new PaymentError("tendered_not_cash", "Tendered/change only applies to cash");
  }

  const after = { ...order, paidTotal: order.paidTotal + amount };
  const statusAfter = paymentStatusFor(after);
  if (statusAfter === "paid") {
    markPaid = items.filter((i) => i.status !== "void" && !i.paid).map((i) => i.id);
  }
  return { amount, tendered, change, itemIds, markPaidItemIds: markPaid, statusAfter };
}

export type RefundInput = {
  /** Refund these paid items (they get voided). */
  itemIds?: number[];
  /** Or a plain amount (e.g. charged twice). */
  amount?: number;
  /** Refund against a specific payment; otherwise newest payments first. */
  paymentId?: number;
};

export type RefundPlan = {
  amount: number;
  allocations: { paymentId: number; amount: number }[];
  voidItemIds: number[];
};

/** `itemsValue`: what the items in `input.itemIds` are worth after discounts (defaults to their prices). */
export function planRefund(order: MathOrder, items: MathItem[], payments: MathPayment[], input: RefundInput, itemsValue?: number): RefundPlan {
  const net = netPaid(order);
  if (net <= 0) throw new PaymentError("nothing_to_refund", "Nothing has been paid");

  let amount: number;
  let voidItemIds: number[] = [];
  if (input.itemIds && input.itemIds.length > 0) {
    if (input.amount !== undefined) throw new PaymentError("amount_with_items", "Send either amount or itemIds, not both");
    if (new Set(input.itemIds).size !== input.itemIds.length) throw new PaymentError("duplicate_item", "The same item was sent twice");
    const byId = new Map(items.map((i) => [i.id, i]));
    let sum = 0;
    for (const id of input.itemIds) {
      const item = byId.get(id);
      if (!item) throw new PaymentError("item_not_in_order", "Item is not part of this order", { itemId: id });
      if (item.status === "void") throw new PaymentError("item_void", "Item was already voided", { itemId: id });
      if (!item.paid) throw new PaymentError("item_not_paid", "Only paid items can be refunded", { itemId: id });
      sum += item.total;
    }
    amount = Math.min(itemsValue ?? sum, net); // a discount means less was collected than the item prices
    voidItemIds = [...input.itemIds];
  } else {
    if (!isPositiveInt(input.amount)) throw new PaymentError("invalid_amount", "Amount must be a positive whole number of fils");
    amount = input.amount;
    if (amount > net) throw new PaymentError("refund_exceeds_paid", "Refund is more than what was paid", { net, amount });
  }

  const allocations: RefundPlan["allocations"] = [];
  let left = amount;
  const candidates = input.paymentId !== undefined ? payments.filter((p) => p.id === input.paymentId) : [...payments].sort((a, b) => b.id - a.id);
  if (input.paymentId !== undefined && candidates.length === 0) {
    throw new PaymentError("payment_not_in_order", "Payment is not part of this order", { paymentId: input.paymentId });
  }
  if (amount === 0) return { amount, allocations, voidItemIds }; // fully discounted items: nothing to hand back
  for (const p of candidates) {
    if (left === 0) break;
    const refundable = p.amount - p.refunded;
    if (refundable <= 0) continue;
    const take = Math.min(refundable, left);
    allocations.push({ paymentId: p.id, amount: take });
    left -= take;
  }
  if (left > 0) throw new PaymentError("refund_exceeds_payment", "Refund is more than the payment(s) can cover", { short: left });
  return { amount, allocations, voidItemIds };
}
