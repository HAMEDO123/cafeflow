import { describe, expect, it } from "vitest";
import { formatMoney, parseAmount } from "@/lib/money";
import {
  amountDue,
  computeTotals,
  extractTax,
  PaymentError,
  paymentStatusFor,
  planPayment,
  planRefund,
  type MathItem,
  type MathOrder,
} from "@/server/order-math";

const items = (): MathItem[] => [
  { id: 1, total: 3500, status: "accepted", paid: false },
  { id: 2, total: 2000, status: "accepted", paid: false },
  { id: 3, total: 4500, status: "pending", paid: false },
  { id: 4, total: 9999, status: "void", paid: false },
];
const order = (paidTotal = 0, refundedTotal = 0, total = 10000): MathOrder => ({ total, paidTotal, refundedTotal });

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(PaymentError);
    return (err as PaymentError).code;
  }
  return undefined;
}

describe("tax extraction (prices include 8%)", () => {
  it("extracts round(total * 8 / 108)", () => {
    expect(extractTax(10800)).toBe(800);
    expect(extractTax(3500)).toBe(259); // 259.26
    expect(extractTax(2700)).toBe(200);
    expect(extractTax(1)).toBe(0);
    expect(extractTax(0)).toBe(0);
    expect(extractTax(1100, 10)).toBe(100);
  });

  it("computes totals from non-void items, discount clamped, tax after discount", () => {
    expect(computeTotals(items(), 0, 8)).toEqual({ subtotal: 10000, discount: 0, total: 10000, tax: 741 });
    expect(computeTotals(items(), 1000, 8)).toEqual({ subtotal: 10000, discount: 1000, total: 9000, tax: 667 });
    expect(computeTotals(items(), 50000, 8)).toMatchObject({ discount: 10000, total: 0, tax: 0 });
    expect(computeTotals(items(), -5, 8)).toMatchObject({ discount: 0 });
  });
});

describe("payment status", () => {
  it("derives unpaid / partial / paid / refunded from net collected", () => {
    expect(paymentStatusFor(order(0))).toBe("unpaid");
    expect(paymentStatusFor(order(4000))).toBe("partial");
    expect(paymentStatusFor(order(10000))).toBe("paid");
    expect(paymentStatusFor(order(10000, 3000))).toBe("partial");
    expect(paymentStatusFor(order(10000, 3000, 7000))).toBe("paid"); // items refunded -> total dropped too
    expect(paymentStatusFor(order(10000, 10000, 0))).toBe("refunded");
    expect(amountDue(order(4000))).toBe(6000);
    expect(amountDue(order(12000))).toBe(0);
  });
});

describe("planPayment", () => {
  it("full payment pays what is due and marks every live item paid", () => {
    const plan = planPayment(order(), items(), { method: "card" });
    expect(plan).toMatchObject({ amount: 10000, tendered: 10000, change: 0, itemIds: null, statusAfter: "paid" });
    expect(plan.markPaidItemIds.sort()).toEqual([1, 2, 3]);
  });

  it("partial payments: first leaves it partial, the last one completes it", () => {
    const first = planPayment(order(), items(), { method: "cash", amount: 4000 });
    expect(first).toMatchObject({ amount: 4000, statusAfter: "partial", markPaidItemIds: [] });
    const second = planPayment(order(4000), items(), { method: "card", amount: 6000 });
    expect(second.statusAfter).toBe("paid");
    expect(second.markPaidItemIds.sort()).toEqual([1, 2, 3]);
  });

  it("cash: tendered gives change; less than the amount is refused", () => {
    expect(planPayment(order(), items(), { method: "cash", amount: 3500, tendered: 5000 })).toMatchObject({ tendered: 5000, change: 1500 });
    expect(codeOf(() => planPayment(order(), items(), { method: "cash", amount: 3500, tendered: 3000 }))).toBe("insufficient_tendered");
    expect(codeOf(() => planPayment(order(), items(), { method: "card", amount: 3500, tendered: 5000 }))).toBe("tendered_not_cash");
  });

  it("refuses overpayment and non-integer / non-positive amounts", () => {
    expect(codeOf(() => planPayment(order(), items(), { method: "cash", amount: 10001 }))).toBe("overpayment");
    expect(codeOf(() => planPayment(order(), items(), { method: "cash", amount: 0 }))).toBe("invalid_amount");
    expect(codeOf(() => planPayment(order(), items(), { method: "cash", amount: -5 }))).toBe("invalid_amount");
    expect(codeOf(() => planPayment(order(), items(), { method: "cash", amount: 12.5 }))).toBe("invalid_amount");
    expect(codeOf(() => planPayment(order(10000), items(), { method: "cash" }))).toBe("nothing_due");
  });

  it("by item: charges the selected items and marks only them paid", () => {
    const plan = planPayment(order(), items(), { method: "cliq", itemIds: [1, 2] });
    expect(plan).toMatchObject({ amount: 5500, itemIds: [1, 2], markPaidItemIds: [1, 2], statusAfter: "partial" });
  });

  it("by item: the last items complete the order", () => {
    const paid = items().map((i) => (i.id <= 2 ? { ...i, paid: true } : i));
    const plan = planPayment(order(5500), paid, { method: "cash", itemIds: [3] });
    expect(plan).toMatchObject({ amount: 4500, statusAfter: "paid", markPaidItemIds: [3] });
  });

  it("by item: capped at what is due after earlier amount payments", () => {
    const plan = planPayment(order(8000), items(), { method: "cash", itemIds: [1] });
    expect(plan.amount).toBe(2000);
    expect(plan.statusAfter).toBe("paid");
  });

  it("by item: refuses paid, void, foreign and duplicate items, and amount+items together", () => {
    const paid = items().map((i) => (i.id === 1 ? { ...i, paid: true } : i));
    expect(codeOf(() => planPayment(order(3500), paid, { method: "cash", itemIds: [1] }))).toBe("item_already_paid");
    expect(codeOf(() => planPayment(order(), items(), { method: "cash", itemIds: [4] }))).toBe("item_void");
    expect(codeOf(() => planPayment(order(), items(), { method: "cash", itemIds: [77] }))).toBe("item_not_in_order");
    expect(codeOf(() => planPayment(order(), items(), { method: "cash", itemIds: [1, 1] }))).toBe("duplicate_item");
    expect(codeOf(() => planPayment(order(), items(), { method: "cash", itemIds: [1], amount: 100 }))).toBe("amount_with_items");
  });
});

describe("planRefund", () => {
  const paidItems = () => items().map((i) => (i.status === "void" ? i : { ...i, paid: true }));
  const payments = [
    { id: 10, amount: 4000, refunded: 0 },
    { id: 11, amount: 6000, refunded: 0 },
  ];

  it("refunding items returns their total and voids them; order stays paid after recompute", () => {
    const plan = planRefund(order(10000), paidItems(), payments, { itemIds: [2] });
    expect(plan).toEqual({ amount: 2000, allocations: [{ paymentId: 11, amount: 2000 }], voidItemIds: [2] });
    const remaining = paidItems().map((i) => (i.id === 2 ? { ...i, status: "void" as const } : i));
    const totals = computeTotals(remaining, 0, 8);
    expect(paymentStatusFor({ total: totals.total, paidTotal: 10000, refundedTotal: 2000 })).toBe("paid");
  });

  it("allocates newest payment first and spills into older ones", () => {
    const plan = planRefund(order(10000), paidItems(), payments, { amount: 7000 });
    expect(plan.allocations).toEqual([
      { paymentId: 11, amount: 6000 },
      { paymentId: 10, amount: 1000 },
    ]);
  });

  it("respects a chosen payment and what was already refunded on it", () => {
    const partlyRefunded = [payments[0], { ...payments[1], refunded: 5000 }];
    expect(planRefund(order(10000, 5000), paidItems(), partlyRefunded, { amount: 1000, paymentId: 11 }).allocations).toEqual([{ paymentId: 11, amount: 1000 }]);
    expect(codeOf(() => planRefund(order(10000, 5000), paidItems(), partlyRefunded, { amount: 2000, paymentId: 11 }))).toBe("refund_exceeds_payment");
    expect(codeOf(() => planRefund(order(10000), paidItems(), payments, { amount: 100, paymentId: 99 }))).toBe("payment_not_in_order");
  });

  it("a plain amount refund lowers what the order is worth, so it stays paid (nothing owed again)", () => {
    const plan = planRefund(order(10000), paidItems(), payments, { amount: 3000 });
    const { total } = computeTotals(paidItems(), 0, 0, plan.amount);
    expect(total).toBe(7000);
    expect(paymentStatusFor(order(10000, 3000, total))).toBe("paid");
  });

  it("refunding everything ends as refunded", () => {
    const plan = planRefund(order(10000), paidItems(), payments, { itemIds: [1, 2, 3] });
    expect(plan.amount).toBe(10000);
    expect(paymentStatusFor({ total: 0, paidTotal: 10000, refundedTotal: plan.amount })).toBe("refunded");
  });

  it("item refunds are capped at net collected (e.g. after a discount)", () => {
    const plan = planRefund(order(9000, 0, 9000), paidItems(), [{ id: 10, amount: 9000, refunded: 0 }], { itemIds: [1, 2, 3] });
    expect(plan.amount).toBe(9000);
  });

  it("refuses refunds beyond what was paid, of unpaid items, or with nothing paid", () => {
    expect(codeOf(() => planRefund(order(10000), paidItems(), payments, { amount: 10001 }))).toBe("refund_exceeds_paid");
    expect(codeOf(() => planRefund(order(4000), items(), payments, { itemIds: [1] }))).toBe("item_not_paid");
    expect(codeOf(() => planRefund(order(0), items(), [], { amount: 100 }))).toBe("nothing_to_refund");
    expect(codeOf(() => planRefund(order(10000, 10000, 0), paidItems(), payments, { amount: 1 }))).toBe("nothing_to_refund");
  });
});

describe("money formatting", () => {
  it("formats fils in CafeFlow's style", () => {
    expect(formatMoney(3500, "ar")).toBe("3.50 د.أ");
    expect(formatMoney(3500, "en")).toBe("JD 3.50");
    expect(formatMoney(259, "en", 3)).toBe("JD 0.259");
    expect(formatMoney(255, "en")).toBe("JD 0.26");
    expect(parseAmount("3.5")).toBe(3500);
    expect(parseAmount("12,750")).toBe(12750);
    expect(parseAmount("abc")).toBeNull();
  });
});
