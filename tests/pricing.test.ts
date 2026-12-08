import { describe, expect, it } from "vitest";
import { computeLine, PricingError, type LineInput, type PricingProduct } from "@/server/pricing";

const BRANCH = 3;

const latte: PricingProduct = {
  id: 1,
  nameAr: "لاتيه",
  nameEn: "Latte",
  price: 2500,
  active: true,
  categoryActive: true,
  offBranchIds: [],
  sizes: [],
  groups: [
    {
      id: 10,
      nameAr: "الحليب",
      nameEn: "Milk",
      required: true,
      min: 1,
      max: 1,
      options: [
        { id: 11, nameAr: "طازج", nameEn: "Fresh", price: 0 },
        { id: 12, nameAr: "شوفان", nameEn: "Oat", price: 400 },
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
        { id: 21, nameAr: "شوت", nameEn: "Shot", price: 400 },
        { id: 22, nameAr: "كريما", nameEn: "Cream", price: 400 },
        { id: 23, nameAr: "مكسرات", nameEn: "Nuts", price: 500 },
      ],
    },
  ],
};

const coldBrew: PricingProduct = {
  id: 2,
  nameAr: "كولد برو",
  nameEn: "Cold Brew",
  price: 3000,
  active: true,
  categoryActive: true,
  offBranchIds: [7],
  sizes: [
    { id: 31, nameAr: "صغير", nameEn: "Small", price: 3000 },
    { id: 32, nameAr: "وسط", nameEn: "Medium", price: 3600 },
  ],
  groups: [],
};

const line = (input: Partial<LineInput> & { productId?: number }): LineInput => ({ productId: 1, qty: 1, optionIds: [11], ...input });

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(PricingError);
    return (err as PricingError).code;
  }
  return undefined;
}

describe("computeLine: prices", () => {
  it("base price + required option + extras, times qty", () => {
    const out = computeLine(latte, line({ optionIds: [12, 21, 23], qty: 3 }), BRANCH);
    expect(out.unitPrice).toBe(2500 + 400 + 400 + 500);
    expect(out.total).toBe(3800 * 3);
    expect(out.size).toBeNull();
    expect(out.options.map((o) => o.id)).toEqual([12, 21, 23]);
    expect(out.options[0]).toMatchObject({ groupId: 10, groupNameEn: "Milk", nameEn: "Oat", price: 400 });
  });

  it("uses the size price (not the base price) when the product has sizes", () => {
    const out = computeLine(coldBrew, { productId: 2, sizeId: 32, qty: 2 }, BRANCH);
    expect(out.unitPrice).toBe(3600);
    expect(out.total).toBe(7200);
    expect(out.size).toEqual({ id: 32, nameAr: "وسط", nameEn: "Medium", price: 3600 });
  });

  it("snapshots options in the product's group order regardless of input order", () => {
    const out = computeLine(latte, line({ optionIds: [22, 11] }), BRANCH);
    expect(out.options.map((o) => o.id)).toEqual([11, 22]);
  });

  it("accepts a matching expectedUnitPrice and trims the note", () => {
    const out = computeLine(latte, line({ optionIds: [12], expectedUnitPrice: 2900, note: "  بدون سكر  " }), BRANCH);
    expect(out.unitPrice).toBe(2900);
    expect(out.note).toBe("بدون سكر");
  });
});

describe("computeLine: rejects tampering and invalid input", () => {
  it("rejects a tampered client price", () => {
    expect(codeOf(() => computeLine(latte, line({ optionIds: [12], expectedUnitPrice: 100 }), BRANCH))).toBe("price_changed");
  });

  it("rejects an option that belongs to another product", () => {
    expect(codeOf(() => computeLine(latte, line({ optionIds: [11, 999] }), BRANCH))).toBe("invalid_option");
  });

  it("rejects a size from another product, or a size on a product without sizes", () => {
    expect(codeOf(() => computeLine(coldBrew, { productId: 2, sizeId: 99, qty: 1 }, BRANCH))).toBe("invalid_size");
    expect(codeOf(() => computeLine(latte, line({ sizeId: 31 }), BRANCH))).toBe("invalid_size");
  });

  it("requires a size when the product has sizes", () => {
    expect(codeOf(() => computeLine(coldBrew, { productId: 2, qty: 1 }, BRANCH))).toBe("size_required");
  });

  it("enforces required groups and max", () => {
    expect(codeOf(() => computeLine(latte, line({ optionIds: [] }), BRANCH))).toBe("too_few_options");
    expect(codeOf(() => computeLine(latte, line({ optionIds: [11, 12] }), BRANCH))).toBe("too_many_options");
    expect(codeOf(() => computeLine(latte, line({ optionIds: [11, 21, 22, 23] }), BRANCH))).toBe("too_many_options");
  });

  it("treats required=true as min 1 even if min is 0", () => {
    const loose = { ...latte, groups: [{ ...latte.groups[0], min: 0 }] };
    expect(codeOf(() => computeLine(loose, line({ optionIds: [] }), BRANCH))).toBe("too_few_options");
  });

  it("rejects duplicated options", () => {
    expect(codeOf(() => computeLine(latte, line({ optionIds: [11, 21, 21] }), BRANCH))).toBe("duplicate_option");
  });

  it("rejects bad quantities", () => {
    for (const qty of [0, -1, 100, 1.5]) expect(codeOf(() => computeLine(latte, line({ qty }), BRANCH))).toBe("invalid_qty");
  });

  it("rejects unknown, inactive, hidden-category and branch-off products", () => {
    expect(codeOf(() => computeLine(undefined, line({}), BRANCH))).toBe("product_not_found");
    expect(codeOf(() => computeLine({ ...latte, active: false }, line({}), BRANCH))).toBe("product_unavailable");
    expect(codeOf(() => computeLine({ ...latte, categoryActive: false }, line({}), BRANCH))).toBe("product_unavailable");
    expect(codeOf(() => computeLine(coldBrew, { productId: 2, sizeId: 31, qty: 1 }, 7))).toBe("product_unavailable");
  });

  it("rejects overly long notes", () => {
    expect(codeOf(() => computeLine(latte, line({ note: "x".repeat(201) }), BRANCH))).toBe("note_too_long");
  });
});
