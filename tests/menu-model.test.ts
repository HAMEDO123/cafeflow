import { describe, expect, it } from "vitest";
import {
  canQuickAdd,
  defaultSelection,
  isSelectionValid,
  normalizeSearch,
  rawStep,
  selectionSummary,
  unitPrice,
  type MenuProduct,
  type TableOrder,
} from "@/components/menu/model";
import { computeLine, type PricingProduct } from "@/server/pricing";

const latte: MenuProduct = {
  id: 4,
  categoryId: 1,
  nameAr: "الموند لاتيه",
  nameEn: "Almond Latte",
  descAr: null,
  descEn: null,
  price: 3500,
  image: null,
  tags: [],
  featured: false,
  active: true,
  available: true,
  sort: 0,
  offBranchIds: [],
  sizes: [
    { id: 1, nameAr: "صغير", nameEn: "Small", price: 3500, isDefault: true },
    { id: 2, nameAr: "وسط", nameEn: "Medium", price: 4100, isDefault: false },
  ],
  optionGroups: [
    {
      id: 10,
      nameAr: "الحليب",
      nameEn: "Milk",
      required: true,
      min: 1,
      max: 1,
      options: [
        { id: 11, nameAr: "طازج", nameEn: "Fresh", price: 0, isDefault: true },
        { id: 12, nameAr: "شوفان", nameEn: "Oat", price: 400, isDefault: false },
      ],
    },
    {
      id: 20,
      nameAr: "إضافات",
      nameEn: "Extras",
      required: false,
      min: 0,
      max: 2,
      options: [
        { id: 21, nameAr: "شوت", nameEn: "Shot", price: 400, isDefault: false },
        { id: 22, nameAr: "كريما", nameEn: "Cream", price: 400, isDefault: false },
      ],
    },
  ],
};

const asPricing = (p: MenuProduct): PricingProduct => ({
  id: p.id,
  nameAr: p.nameAr,
  nameEn: p.nameEn,
  price: p.price,
  active: p.active,
  categoryActive: true,
  offBranchIds: p.offBranchIds,
  sizes: p.sizes,
  groups: p.optionGroups,
});

describe("customer menu model", () => {
  it("defaults to the default size and default options", () => {
    expect(defaultSelection(latte)).toEqual({ sizeId: 1, optionIds: [11] });
    expect(canQuickAdd(latte)).toBe(true);
  });

  it("needs the product view when a required group has no default", () => {
    const noDefault: MenuProduct = {
      ...latte,
      optionGroups: [{ ...latte.optionGroups[0], options: latte.optionGroups[0].options.map((o) => ({ ...o, isDefault: false })) }],
    };
    expect(canQuickAdd(noDefault)).toBe(false);
  });

  it("matches the server price for every combination it shows", () => {
    const selections = [
      { sizeId: 1, optionIds: [11] },
      { sizeId: 2, optionIds: [12] },
      { sizeId: 2, optionIds: [12, 21, 22] },
      { sizeId: 1, optionIds: [11, 22] },
    ];
    for (const sel of selections) {
      expect(isSelectionValid(latte, sel)).toBe(true);
      const server = computeLine(asPricing(latte), { productId: latte.id, ...sel, qty: 1 }, 3);
      expect(unitPrice(latte, sel)).toBe(server.unitPrice);
    }
  });

  it("rejects selections the server would reject", () => {
    expect(isSelectionValid(latte, { sizeId: null, optionIds: [11] })).toBe(false);
    expect(isSelectionValid(latte, { sizeId: 1, optionIds: [] })).toBe(false);
    expect(isSelectionValid(latte, { sizeId: 1, optionIds: [11, 12] })).toBe(false);
  });

  it("summarises the selection in the chosen language", () => {
    expect(selectionSummary(latte, { sizeId: 2, optionIds: [12, 21] }, "en")).toBe("Medium · Oat · Shot");
    expect(selectionSummary(latte, { sizeId: 2, optionIds: [12, 21] }, "ar")).toBe("وسط · شوفان · شوت");
  });

  it("folds Arabic letter variants for search", () => {
    expect(normalizeSearch("إسبريسو")).toBe(normalizeSearch("اسبريسو"));
    expect(normalizeSearch("قهوة")).toBe("قهوه");
    expect(normalizeSearch("  Iced   LATTE ")).toBe("iced latte");
  });

  it("maps the order to a tracking step", () => {
    const order = (status: TableOrder["status"], rounds: TableOrder["rounds"]) => ({ status, rounds }) as TableOrder;
    expect(rawStep(order("pending", [{ round: 1, status: "pending" }]))).toBe(0);
    expect(rawStep(order("accepted", [{ round: 1, status: "accepted" }]))).toBe(2);
    expect(rawStep(order("accepted", [{ round: 1, status: "accepted" }, { round: 2, status: "pending" }]))).toBe(0);
    expect(rawStep(order("ready", [{ round: 1, status: "accepted" }]))).toBe(3);
    expect(rawStep(order("served", [{ round: 1, status: "accepted" }]))).toBe(3);
  });
});
