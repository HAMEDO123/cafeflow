/**
 * Admin server modules against the seeded cafeflow_test database.
 */
import { afterAll, describe, expect, it } from "vitest";
import { getPool } from "@/db";
import { getAdminProduct, normalizeProductInput, productInputSchema, saveProduct, deleteProduct } from "@/server/admin-menu";
import { createStaff, resetStaffPin, updateStaff } from "@/server/admin-staff";
import { createTables, deleteTable, updateTable } from "@/server/admin-tables";
import { updateSettings } from "@/server/admin-settings";
import { subscribe, type StampedEvent } from "@/server/bus";
import { AppError } from "@/server/errors";
import { getMenu, listBranches } from "@/server/menu";
import { priceLine } from "@/server/pricing";
import { getSettings } from "@/server/settings";
import { loginStaffPin } from "@/server/auth";

afterAll(async () => {
  await getPool().end();
});

const baseInput = (categoryId: number) =>
  productInputSchema.parse({
    categoryId,
    nameAr: "اختبار",
    nameEn: "Admin test",
    price: 9999,
    sizes: [
      { nameAr: "صغير", nameEn: "Small", price: 3000 },
      { nameAr: "كبير", nameEn: "Large", price: 3600, isDefault: true },
    ],
    optionGroups: [
      {
        nameAr: "حليب",
        nameEn: "Milk",
        required: true,
        min: 0,
        max: 5,
        options: [
          { nameAr: "عادي", nameEn: "Regular", price: 0, isDefault: true },
          { nameAr: "شوفان", nameEn: "Oat", price: 400, isDefault: true },
        ],
      },
    ],
  });

describe("normalizeProductInput", () => {
  it("derives the price from the cheapest size and clamps group limits", () => {
    const out = normalizeProductInput(baseInput(1));
    expect(out.price).toBe(3000);
    expect(out.sizes.filter((s) => s.isDefault)).toHaveLength(1);
    expect(out.optionGroups[0]).toMatchObject({ min: 1, max: 2 });
  });
});

describe("saveProduct", () => {
  it("creates, updates in place (stable ids) and is priced by pricing.ts", async () => {
    const menu = await getMenu({ branchId: null, includeInactive: true });
    const categoryId = menu.categories[0].id;
    const events: StampedEvent[] = [];
    const off = subscribe((e) => events.push(e));

    const created = await saveProduct(null, baseInput(categoryId));
    expect(created.price).toBe(3000);
    expect(created.sizes.map((s) => s.isDefault)).toEqual([false, true]);
    expect(events.some((e) => e.type === "menu.updated")).toBe(true);

    // Edit: change a size price, drop an option, add an option, keep ids of the rest.
    const [small, large] = created.sizes;
    const group = created.optionGroups[0];
    const updated = await saveProduct(created.id, {
      ...baseInput(categoryId),
      sizes: [
        { id: small.id, nameAr: small.nameAr, nameEn: small.nameEn, price: 2800, isDefault: true },
        { id: large.id, nameAr: large.nameAr, nameEn: large.nameEn, price: 3600, isDefault: false },
      ],
      optionGroups: [
        {
          id: group.id,
          nameAr: group.nameAr,
          nameEn: group.nameEn,
          required: true,
          min: 1,
          max: 1,
          options: [
            { id: group.options[0].id, nameAr: "عادي", nameEn: "Regular", price: 0, isDefault: true },
            { nameAr: "لوز", nameEn: "Almond", price: 500, isDefault: false },
          ],
        },
      ],
    });
    off();
    expect(updated.price).toBe(2800);
    expect(updated.sizes.map((s) => s.id)).toEqual([small.id, large.id]);
    expect(updated.optionGroups[0].id).toBe(group.id);
    expect(updated.optionGroups[0].options.map((o) => o.nameEn)).toEqual(["Regular", "Almond"]);

    const branches = await listBranches();
    const almond = updated.optionGroups[0].options[1];
    const line = await priceLine({ productId: updated.id, sizeId: large.id, optionIds: [almond.id], qty: 2 }, { branchId: branches[0].id });
    expect(line.unitPrice).toBe(4100);

    // Off at one branch -> unavailable there only.
    await saveProduct(updated.id, { ...baseInput(categoryId), offBranchIds: [branches[0].id] });
    const p = await getAdminProduct(updated.id);
    expect(p.offBranchIds).toEqual([branches[0].id]);
    await expect(priceLine({ productId: p.id, sizeId: p.sizes[0].id, optionIds: [p.optionGroups[0].options[0].id], qty: 1 }, { branchId: branches[0].id })).rejects.toMatchObject({
      code: "product_unavailable",
    });

    await deleteProduct(updated.id);
    await expect(getAdminProduct(updated.id)).rejects.toBeInstanceOf(AppError);
  });

  it("refuses rows that belong to another product", async () => {
    const menu = await getMenu({ branchId: null, includeInactive: true });
    const sized = menu.categories.flatMap((c) => c.products).find((x) => x.sizes.length > 0)!;
    const other = menu.categories.flatMap((c) => c.products).find((x) => x.id !== sized.id && x.sizes.length > 0)!;
    const input = baseInput(sized.categoryId);
    input.sizes[0] = { ...input.sizes[0], id: other.sizes[0].id };
    await expect(saveProduct(sized.id, input)).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("tables, staff and settings", () => {
  it("adds tables with unique labels and regenerates tokens", async () => {
    const [branch] = await listBranches();
    const [t1] = await createTables({ branchId: branch.id, labels: ["ADM-1"] });
    expect(t1.token).toMatch(/^[\w-]{16}$/);
    await expect(createTables({ branchId: branch.id, labels: ["ADM-1"] })).rejects.toMatchObject({ code: "table_label_taken" });
    const t2 = await updateTable(t1.id, { regenerateToken: true });
    expect(t2.token).not.toBe(t1.token);
    await deleteTable(t1.id);
  });

  it("creates staff, resets a PIN and protects the last owner", async () => {
    const branches = await listBranches();
    const midtown = branches.find((b) => b.slug === "midtown")!;
    const w = await createStaff({ name: "Admin test waiter", role: "waiter", branchId: midtown.id, active: true, portals: [], pin: "1357" });
    expect(w.hasPin).toBe(true);
    await resetStaffPin(w.id, "2468");
    // loginStaffPin sets a cookie; outside a request it throws after the PIN check, so check the PIN error only.
    await expect(loginStaffPin({ app: "waiter", name: "Admin test waiter", pin: "1357", branchId: midtown.id })).rejects.toMatchObject({ code: "invalid_login" });
    // PINs switched off (STAFF_PINS_OFF=1): the name alone gets past the PIN check, a wrong name still doesn't
    process.env.STAFF_PINS_OFF = "1";
    try {
      await expect(loginStaffPin({ app: "pos", name: "Admin test waiter", pin: "", branchId: midtown.id })).rejects.toMatchObject({ code: "wrong_portal" });
      await expect(loginStaffPin({ app: "waiter", name: "Nobody here", pin: "", branchId: midtown.id })).rejects.toMatchObject({ code: "invalid_login" });
    } finally {
      delete process.env.STAFF_PINS_OFF;
    }
    await expect(loginStaffPin({ app: "pos", name: "Admin test waiter", pin: "", branchId: midtown.id })).rejects.toMatchObject({ code: "invalid_login" });
    // the right PIN at someone else's portal names theirs; the wrong branch is refused
    await expect(loginStaffPin({ app: "pos", name: "admin TEST  waiter", pin: "2468", branchId: midtown.id })).rejects.toMatchObject({ code: "wrong_portal", details: { portals: ["waiter"] } });
    await expect(loginStaffPin({ app: "stock", name: "Admin test waiter", pin: "2468", branchId: midtown.id })).rejects.toMatchObject({ code: "wrong_portal" });
    await expect(loginStaffPin({ app: "waiter", name: "Admin test waiter", pin: "2468", branchId: branches.find((b) => b.slug !== "midtown")!.id })).rejects.toMatchObject({ code: "staff_other_branch" });
    // an extra portal opens that one only
    const more = await updateStaff(w.id, { portals: ["stock", "waiter"] }, 0);
    expect(more.portals).toEqual(["stock"]);
    await expect(loginStaffPin({ app: "pos", name: "Admin test waiter", pin: "2468", branchId: midtown.id })).rejects.toMatchObject({ code: "wrong_portal", details: { portals: ["waiter", "stock"] } });
    // two people who could meet at a portal need different names
    await expect(createStaff({ name: "Admin Test Waiter", role: "stock", branchId: midtown.id, active: true, portals: [], pin: "1357" })).rejects.toMatchObject({ code: "staff_name_taken" });
    const cashier2 = await createStaff({ name: "Admin test waiter", role: "cashier", branchId: midtown.id, active: true, portals: [], pin: "1357" });
    await updateStaff(cashier2.id, { active: false }, 0);
    await expect(createStaff({ name: "No pin", role: "cashier", branchId: null, active: true, portals: [] })).rejects.toMatchObject({ code: "pin_required" });
    await updateStaff(w.id, { active: false }, 0);
    await expect(updateStaff(1, { role: "manager" }, 1)).rejects.toMatchObject({ code: "cannot_demote_self" });
    await expect(updateStaff(1, { active: false }, 999)).rejects.toMatchObject({ code: "last_owner" });
  });

  it("updates settings and clears the cache", async () => {
    const before = await getSettings();
    const after = await updateSettings({ whatsapp: "079 123 4567", taxRate: before.taxRate });
    expect(after.whatsapp).toBe("0791234567");
    await updateSettings({ whatsapp: before.whatsapp });
    expect((await getSettings()).whatsapp).toBe(before.whatsapp);
  });
});
