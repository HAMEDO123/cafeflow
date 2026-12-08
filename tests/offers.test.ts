import { describe, expect, it } from "vitest";
import { ammanNow, offerIsOn, offerPercent, withOffer, type OfferRule } from "@/lib/offers";
import { computeLine, type PricingProduct } from "@/server/pricing";

const base: OfferRule = { id: 1, productId: 1, percent: 20, branchIds: [], startsOn: null, endsOn: null, days: [], fromMinute: null, toMinute: null, active: true };
const at = (date: string, dow: number, hh: number, mm = 0) => ({ date, dow, minute: hh * 60 + mm });
// 2026-11-27 is a Friday (dow 5)
const FRI_4PM = at("2026-11-27", 5, 16);

describe("when an offer is on", () => {
  it("with no limits it is always on; switched off it never is", () => {
    expect(offerIsOn(base, 3, FRI_4PM)).toBe(true);
    expect(offerIsOn({ ...base, active: false }, 3, FRI_4PM)).toBe(false);
  });
  it("branches: only the ones picked (none picked = all)", () => {
    expect(offerIsOn({ ...base, branchIds: [3, 4] }, 3, FRI_4PM)).toBe(true);
    expect(offerIsOn({ ...base, branchIds: [4] }, 3, FRI_4PM)).toBe(false);
  });
  it("dates are inclusive at both ends", () => {
    const o = { ...base, startsOn: "2026-11-27", endsOn: "2026-11-30" };
    expect(offerIsOn(o, 3, FRI_4PM)).toBe(true);
    expect(offerIsOn(o, 3, at("2026-11-30", 1, 23, 59))).toBe(true);
    expect(offerIsOn(o, 3, at("2026-11-26", 4, 12))).toBe(false);
    expect(offerIsOn(o, 3, at("2026-12-01", 2, 0))).toBe(false);
  });
  it("days of the week", () => {
    expect(offerIsOn({ ...base, days: [5] }, 3, FRI_4PM)).toBe(true);
    expect(offerIsOn({ ...base, days: [0, 6] }, 3, FRI_4PM)).toBe(false);
  });
  it("hours: from is in, to is out; a range past midnight works", () => {
    const happy = { ...base, fromMinute: 15 * 60, toMinute: 17 * 60 };
    expect(offerIsOn(happy, 3, FRI_4PM)).toBe(true);
    expect(offerIsOn(happy, 3, at("2026-11-27", 5, 15))).toBe(true);
    expect(offerIsOn(happy, 3, at("2026-11-27", 5, 17))).toBe(false);
    const night = { ...base, fromMinute: 22 * 60, toMinute: 2 * 60 };
    expect(offerIsOn(night, 3, at("2026-11-27", 5, 23))).toBe(true);
    expect(offerIsOn(night, 3, at("2026-11-27", 5, 1))).toBe(true);
    expect(offerIsOn(night, 3, at("2026-11-27", 5, 12))).toBe(false);
  });
  it("the biggest offer that is on wins", () => {
    expect(offerPercent([base, { ...base, id: 2, percent: 30, days: [5] }, { ...base, id: 3, percent: 50, active: false }], 3, FRI_4PM)).toBe(30);
    expect(offerPercent([], 3, FRI_4PM)).toBe(0);
  });
  it("prices round to whole fils", () => {
    expect(withOffer(2800, 20)).toBe(2240);
    expect(withOffer(2850, 15)).toBe(2423);
    expect(withOffer(2800, 0)).toBe(2800);
  });
  it("Amman time: 22:30 UTC is already the next day in Amman (UTC+3)", () => {
    const n = ammanNow(new Date("2026-11-26T22:30:00Z"));
    expect(n.date).toBe("2026-11-27");
    expect(n.dow).toBe(5);
    expect(n.minute).toBe(90);
  });
});

describe("pricing with an offer", () => {
  const latte: PricingProduct = {
    id: 1, nameAr: "لاتيه", nameEn: "Latte", price: 2500, active: true, categoryActive: true, offBranchIds: [],
    offers: [{ ...base, percent: 20 }],
    sizes: [],
    groups: [{ id: 10, nameAr: "حليب", nameEn: "Milk", required: false, min: 0, max: 1, options: [{ id: 12, nameAr: "شوفان", nameEn: "Oat", price: 400 }] }],
  };
  it("the whole item (with its options) is charged at the offer price, and the percent is kept", () => {
    const out = computeLine(latte, { productId: 1, qty: 2, optionIds: [12] }, 3, FRI_4PM);
    expect(out.unitPrice).toBe(withOffer(2900, 20));
    expect(out.total).toBe(withOffer(2900, 20) * 2);
    expect(out.offerPercent).toBe(20);
  });
  it("the price the screen showed (the offer price) is accepted; the old one is not", () => {
    expect(computeLine(latte, { productId: 1, qty: 1, expectedUnitPrice: 2000 }, 3, FRI_4PM).unitPrice).toBe(2000);
    expect(() => computeLine(latte, { productId: 1, qty: 1, expectedUnitPrice: 2500 }, 3, FRI_4PM)).toThrow();
  });
  it("outside its branch or time the normal price applies", () => {
    const p = { ...latte, offers: [{ ...base, branchIds: [9] }] };
    const out = computeLine(p, { productId: 1, qty: 1 }, 3, FRI_4PM);
    expect(out.unitPrice).toBe(2500);
    expect(out.offerPercent).toBeNull();
  });
});
