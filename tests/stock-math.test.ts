import { describe, expect, it } from "vitest";
import {
  consumptionOrder,
  dispatchNeed,
  marginFor,
  movingAverageMf,
  outIngredients,
  planConsumption,
  prepUnitCostMf,
  purchasePriceToMf,
  reorderSuggestion,
  requirementCost,
  requirementsFor,
  scaleLines,
  tempInRange,
} from "@/server/stock-math";

// item ids
const BEANS = 1;
const MILK = 2;
const OAT = 3;
const SYRUP = 4;
const CUP_S = 5;
const CUP_M = 6;
const DECAF = 7;

const SMALL = 100;
const MEDIUM = 101;

const latte = [
  { itemId: BEANS, sizeId: null, qty: 18 },
  { itemId: MILK, sizeId: SMALL, qty: 200 },
  { itemId: MILK, sizeId: MEDIUM, qty: 280 },
  { itemId: SYRUP, sizeId: SMALL, qty: 20 },
  { itemId: SYRUP, sizeId: MEDIUM, qty: 25 },
  { itemId: CUP_S, sizeId: SMALL, qty: 1 },
  { itemId: CUP_M, sizeId: MEDIUM, qty: 1 },
];

describe("recipe requirements", () => {
  it("uses the size's lines plus the all-sizes lines, times qty", () => {
    const req = requirementsFor({ lines: latte, sizeId: MEDIUM, effects: [], qty: 2 });
    expect(Object.fromEntries(req)).toEqual({ [BEANS]: 36, [MILK]: 560, [SYRUP]: 50, [CUP_M]: 2 });
  });

  it("replace swaps an ingredient at the same qty; add adds", () => {
    const req = requirementsFor({
      lines: latte,
      sizeId: SMALL,
      effects: [
        { kind: "replace", itemId: OAT, replacesItemId: MILK, qty: null },
        { kind: "add", itemId: BEANS, replacesItemId: null, qty: 9 },
      ],
      qty: 1,
    });
    expect(req.get(MILK)).toBeUndefined();
    expect(req.get(OAT)).toBe(200);
    expect(req.get(BEANS)).toBe(27);
  });

  it("replace at a given qty, 0 removes, and replacing a missing item does nothing", () => {
    const given = requirementsFor({ lines: latte, sizeId: SMALL, effects: [{ kind: "replace", itemId: OAT, replacesItemId: MILK, qty: 150 }], qty: 1 });
    expect(given.get(OAT)).toBe(150);
    const removed = requirementsFor({ lines: latte, sizeId: SMALL, effects: [{ kind: "replace", itemId: MILK, replacesItemId: MILK, qty: 0 }], qty: 1 });
    expect(removed.has(MILK)).toBe(false);
    const noop = requirementsFor({ lines: latte, sizeId: SMALL, effects: [{ kind: "replace", itemId: DECAF, replacesItemId: 999, qty: null }], qty: 1 });
    expect(noop.has(DECAF)).toBe(false);
  });

  it("a slice is 1/12 of a cake", () => {
    const req = requirementsFor({ lines: [{ itemId: 9, sizeId: null, qty: 0.0833 }], sizeId: null, effects: [], qty: 12 });
    expect(req.get(9)).toBeCloseTo(1, 2);
  });
});

describe("costing", () => {
  it("costs a recipe in fils from milli-fils per base unit", () => {
    const costs = new Map([
      [BEANS, 18_000], // 18 JOD/kg
      [MILK, 950], // 0.95 JOD/L
      [SYRUP, 3_000],
      [CUP_S, 60_000],
    ]);
    const req = requirementsFor({ lines: latte, sizeId: SMALL, effects: [], qty: 1 });
    expect(requirementCost(req, costs)).toBeCloseTo(324 + 190 + 60 + 60, 6);
  });

  it("margin and food cost are on the price without the 8% tax", () => {
    const m = marginFor(3500, 634, 8);
    expect(m.priceExTax).toBeCloseTo(3240.74, 2);
    expect(m.profit).toBeCloseTo(2606.74, 2);
    expect(m.foodCostPct).toBeCloseTo(19.56, 1);
    expect(m.marginPct).toBeCloseTo(80.44, 1);
  });

  it("prep unit cost = inputs / yield (almond syrup: 3 JOD per litre)", () => {
    const costs = new Map([
      [10, 900], // sugar 0.9 JOD/kg
      [11, 0], // water
      [12, 41_000], // extract 41 JOD/L
    ]);
    expect(prepUnitCostMf([{ itemId: 10, qty: 600 }, { itemId: 11, qty: 500 }, { itemId: 12, qty: 60 }], 1000, costs)).toBe(3000);
  });

  it("moving average restarts when stock is not positive", () => {
    expect(movingAverageMf(10, 1000, 10, 2000)).toBe(1500);
    expect(movingAverageMf(-5, 1000, 10, 2000)).toBe(2000);
    expect(purchasePriceToMf(950, 1000)).toBe(950);
    expect(purchasePriceToMf(45_000, 1000)).toBe(45_000);
  });

  it("copies a size scaled by a factor", () => {
    expect(scaleLines([{ qty: 200 }, { qty: 18 }], 1.4)).toEqual([{ qty: 280 }, { qty: 25.2 }]);
  });
});

describe("FIFO by expiry", () => {
  const batches = [
    { id: 1, locationId: 50, qty: 5, expiresOn: "2026-11-25", receivedAt: "2026-11-10" },
    { id: 2, locationId: 50, qty: 5, expiresOn: "2026-11-20", receivedAt: "2026-11-12" },
    { id: 3, locationId: 60, qty: 5, expiresOn: "2026-11-19", receivedAt: "2026-11-12" },
    { id: 4, locationId: 50, qty: 5, expiresOn: null, receivedAt: "2026-11-01" },
  ];

  it("takes the default location first, earliest expiry first, no-expiry last", () => {
    expect(consumptionOrder(batches, 50).map((b) => b.id)).toEqual([2, 1, 4, 3]);
    expect(consumptionOrder(batches, null).map((b) => b.id)).toEqual([3, 2, 1, 4]);
  });

  it("plans across batches and reports the deficit", () => {
    expect(planConsumption(batches, 7, 50)).toEqual({ takes: [{ batchId: 2, qty: 5 }, { batchId: 1, qty: 2 }], deficit: 0 });
    expect(planConsumption(batches, 23, 50).deficit).toBe(3);
    expect(planConsumption([{ ...batches[0], qty: -2 }], 1, 50)).toEqual({ takes: [], deficit: 1 });
  });
});

describe("auto-hide rule", () => {
  const tracked = new Set([BEANS, MILK, CUP_S, CUP_M]);
  it("hides only when every size has an out ingredient; untracked items never hide", () => {
    const stock = new Map([
      [BEANS, 500],
      [MILK, 1000],
      [CUP_S, 10],
      [CUP_M, 0],
    ]);
    expect(outIngredients(latte, [SMALL, MEDIUM], stock, tracked)).toEqual([]);
    stock.set(MILK, 0);
    expect(outIngredients(latte, [SMALL, MEDIUM], stock, tracked)).toEqual([MILK, CUP_M]);
    expect(outIngredients(latte, [SMALL, MEDIUM], new Map([[BEANS, 1]]), new Set([BEANS]))).toEqual([]);
    expect(outIngredients([], [], new Map(), tracked)).toEqual([]);
  });

  it("treats a leftover of 4-decimal rounding as out", () => {
    expect(outIngredients([{ itemId: 9, sizeId: null, qty: 0.0833 }], [], new Map([[9, 0.0004]]), new Set([9]))).toEqual([9]);
  });
});

describe("planning helpers", () => {
  it("suggests whole purchase units up to twice the par", () => {
    expect(reorderSuggestion(4000, 8000, 1000)).toEqual({ baseQty: 12000, purchaseQty: 12 });
    expect(reorderSuggestion(9000, 8000, 1000)).toBeNull();
    expect(dispatchNeed(10, 3, 4)).toBe(3);
    expect(dispatchNeed(10, -2, 0)).toBe(10);
    expect(tempInRange(6.8, 1, 5)).toBe(false);
    expect(tempInRange(-18, -22, -16)).toBe(true);
  });
});
