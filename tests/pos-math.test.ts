/** Pure POS math (src/server/pos-math.ts) and the cashier ticket (src/components/pos/lib/ticket.ts). */
import { describe, expect, it } from "vitest";
import { checkoutBody, emptyTicket, ticketReducer, ticketTotals, type NewLineInput, type Ticket } from "@/components/pos/lib/ticket";
import { computeDiscounts, discountAmount, isValidRule, quickCashAmounts, sameRules, splitEven } from "@/server/pos-math";

const line = (over: Partial<NewLineInput> = {}): NewLineInput => ({
  productId: 1,
  sizeId: null,
  optionIds: [],
  nameAr: "قهوة",
  nameEn: "Coffee",
  metaAr: [],
  metaEn: [],
  unitPrice: 2500,
  qty: 1,
  note: "",
  image: null,
  discount: null,
  ...over,
});

describe("discountAmount", () => {
  it("applies percent and amount rules, clamped to the base", () => {
    expect(discountAmount(3500, { kind: "percent", value: 10 })).toBe(350);
    expect(discountAmount(3333, { kind: "percent", value: 15 })).toBe(500); // 499.95 rounds
    expect(discountAmount(2000, { kind: "amount", value: 500 })).toBe(500);
    expect(discountAmount(2000, { kind: "amount", value: 9000 })).toBe(2000);
    expect(discountAmount(2000, { kind: "percent", value: 100 })).toBe(2000);
  });

  it("ignores invalid rules", () => {
    expect(isValidRule({ kind: "percent", value: 120 })).toBe(false);
    expect(isValidRule({ kind: "amount", value: 10.5 })).toBe(false);
    expect(isValidRule({ kind: "amount", value: 0 })).toBe(false);
    expect(discountAmount(2000, { kind: "percent", value: 0 })).toBe(0);
    expect(discountAmount(0, { kind: "percent", value: 50 })).toBe(0);
  });
});

describe("computeDiscounts", () => {
  it("takes line discounts first, then the order discount on what is left", () => {
    const d = computeDiscounts(
      [
        { key: "a", total: 5000 },
        { key: "b", total: 3000 },
      ],
      new Map([["a", { kind: "percent" as const, value: 10 }]]),
      { kind: "amount", value: 700 },
    );
    expect(d).toMatchObject({ subtotal: 8000, lineTotal: 500, orderAmount: 700, total: 1200, due: 6800 });
    expect(d.lines).toEqual([{ key: "a", amount: 500 }]);
  });

  it("never discounts below zero", () => {
    const d = computeDiscounts([{ key: 1, total: 1000 }], new Map([[1, { kind: "amount" as const, value: 800 }]]), { kind: "percent", value: 100 });
    expect(d.total).toBe(1000);
    expect(d.due).toBe(0);
  });

  it("compares rule sets regardless of order", () => {
    const a = { lines: [{ itemId: 1, kind: "percent", value: 10 }, { itemId: 2, kind: "amount", value: 500 }], order: null };
    const b = { lines: [{ itemId: 2, kind: "amount", value: 500 }, { itemId: 1, kind: "percent", value: 10 }], order: null };
    expect(sameRules(a, b)).toBe(true);
    expect(sameRules(a, { ...b, order: { kind: "percent", value: 5 } })).toBe(false);
  });
});

describe("cash helpers", () => {
  it("offers exact, next JOD and common notes", () => {
    expect(quickCashAmounts(13250)).toEqual([13250, 14000, 20000, 50000]);
    expect(quickCashAmounts(4000)).toEqual([4000, 5000, 10000, 20000]);
    expect(quickCashAmounts(0)).toEqual([]);
  });

  it("splits evenly in 10-fils steps and keeps the sum", () => {
    expect(splitEven(12250, 2)).toEqual([6130, 6120]);
    const parts = splitEven(10000, 3);
    expect(parts.reduce((s, p) => s + p, 0)).toBe(10000);
    expect(parts).toEqual([3340, 3330, 3330]);
  });
});

describe("ticket reducer", () => {
  it("merges identical simple lines and keeps different configurations apart", () => {
    let t = emptyTicket();
    t = ticketReducer(t, { type: "add", line: line() });
    t = ticketReducer(t, { type: "add", line: line() });
    t = ticketReducer(t, { type: "add", line: line({ optionIds: [7], unitPrice: 2900 }) });
    t = ticketReducer(t, { type: "add", line: line({ note: "no sugar" }) });
    expect(t.lines.map((l) => l.qty)).toEqual([2, 1, 1]);
    expect(ticketTotals(t, 8)).toMatchObject({ subtotal: 2500 * 3 + 2900, grand: 10400, tax: 770, amountDue: 10400, count: 4 });
  });

  it("only edits new lines; committed lines can be discounted but not changed", () => {
    const base: Ticket = {
      ...emptyTicket(),
      orderId: "00000000-0000-0000-0000-000000000001",
      lines: [{ ...line(), key: "i:5", itemId: 5 }],
      paidTotal: 1000,
    };
    let t = ticketReducer(base, { type: "qty", key: "i:5", qty: 4 });
    t = ticketReducer(t, { type: "remove", key: "i:5" });
    expect(t.lines[0].qty).toBe(1);
    t = ticketReducer(t, { type: "lineDiscount", key: "i:5", discount: { kind: "amount", value: 500 } });
    expect(ticketTotals(t, 8)).toMatchObject({ grand: 2000, netPaid: 1000, amountDue: 1000 });
    // type/table are locked once the order exists
    expect(ticketReducer(t, { type: "setType", orderType: "dine_in" }).type).toBe("takeaway");
  });

  it("builds the checkout body: new lines by index, committed lines by item id", () => {
    let t: Ticket = { ...emptyTicket(), orderId: "00000000-0000-0000-0000-000000000002", lines: [{ ...line(), key: "i:9", itemId: 9 }] };
    expect(checkoutBody(t)).toBeNull(); // nothing new to send
    t = ticketReducer(t, { type: "add", line: line({ productId: 3, unitPrice: 4000 }) });
    const newKey = t.lines[1].key;
    t = ticketReducer(t, { type: "lineDiscount", key: newKey, discount: { kind: "percent", value: 10 } });
    t = ticketReducer(t, { type: "lineDiscount", key: "i:9", discount: { kind: "amount", value: 100 } });
    const body = checkoutBody(t)!;
    expect(body.items).toEqual([{ productId: 3, sizeId: null, optionIds: [], qty: 1, note: null, expectedUnitPrice: 4000 }]);
    expect(body.discounts?.lines).toEqual([
      { itemId: 9, kind: "amount", value: 100 },
      { newIndex: 0, kind: "percent", value: 10 },
    ]);
  });
});
