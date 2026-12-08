/**
 * Orders from suppliers: the suggested list, placing an order, the WhatsApp message, receiving the
 * delivery against the order, cancelling (src/server/purchase-orders.ts, receiveStock, reorderList).
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import { branches, purchaseOrderLines, purchaseOrders, staff, stockItems, stockItemSites, stockReceipts, supplierItems, suppliers } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { cancelPurchaseOrder, listPurchaseOrders, markPurchaseSent, placePurchaseOrder, waNumber } from "@/server/purchase-orders";
import { receiveStock } from "@/server/stock-ops";
import { reorderList } from "@/server/stock-reports";

const run = Date.now().toString(36);
const fails = async (p: Promise<unknown>) => ((await p.then(() => ({ code: "no error" }), (e) => e)) as { code?: string }).code;
let storeId: number, otherStore: number, milk: number, cups: number, supplierId: number, otherSupplier: number;
let manager: Actor, otherManager: Actor, owner: Actor;

beforeAll(async () => {
  const stores = await db.select().from(branches).where(eq(branches.kind, "store")).orderBy(branches.id);
  storeId = stores[0].id;
  otherStore = stores[1].id;
  // Milk: bought by the litre (1000 ml) at 0.950 JD; cups: a carton of 50 at 2.500 JD.
  const [m] = await db.insert(stockItems).values({ code: `po_milk_${run}`, nameAr: `حليب ${run}`, nameEn: `Milk ${run}`, category: "dairy", baseUnit: "ml", purchaseUnitAr: "لتر", purchaseUnitEn: "L", purchaseFactor: 1000, costMf: 950 }).returning();
  const [c] = await db.insert(stockItems).values({ code: `po_cups_${run}`, nameAr: `كاسات ${run}`, nameEn: `Cups ${run}`, category: "packaging", baseUnit: "pcs", purchaseUnitAr: "كرتونة 50", purchaseUnitEn: "carton of 50", purchaseFactor: 50, costMf: 50_000 }).returning();
  milk = m.id;
  cups = c.id;
  await db.insert(stockItemSites).values([
    { itemId: milk, branchId: storeId, par: 10_000 },
    { itemId: cups, branchId: storeId, par: 100 },
  ]);
  const [s] = await db.insert(suppliers).values({ name: `ألبان ${run}`, phone: "079 123 4567" }).returning();
  const [s2] = await db.insert(suppliers).values({ name: `Other ${run}` }).returning();
  supplierId = s.id;
  otherSupplier = s2.id;
  await db.insert(supplierItems).values([
    { supplierId, itemId: milk },
    { supplierId, itemId: cups },
  ]);
  const [mg] = await db.insert(staff).values({ name: `po mgr ${run}`, role: "manager", branchId: storeId }).returning();
  const [mg2] = await db.insert(staff).values({ name: `po mgr2 ${run}`, role: "manager", branchId: otherStore }).returning();
  const [o] = await db.insert(staff).values({ name: `po owner ${run}`, role: "owner", email: `po${run}@x.local` }).returning();
  manager = { staffId: mg.id, role: "manager", branchId: storeId };
  otherManager = { staffId: mg2.id, role: "manager", branchId: otherStore };
  owner = { staffId: o.id, role: "owner", branchId: null };
});

const suggested = async (itemId: number) => (await reorderList(storeId)).rows.find((r) => r.itemId === itemId);

describe("ordering from a supplier", () => {
  it("suggests what's under par, from its supplier, in purchase units", async () => {
    const r = await suggested(milk);
    expect(r).toMatchObject({ source: "supplier", onOrder: 0, suggestPurchase: 20, suppliers: [expect.objectContaining({ supplierId })] }); // up to 2× par
  });

  it("places an order with the WhatsApp message; the item stops being suggested", async () => {
    const o = await placePurchaseOrder(manager, { supplierId, note: " before 9 ", lines: [{ itemId: milk, qty: 12 }, { itemId: cups, qty: 2 }, { itemId: milk, qty: 8 }] });
    expect(o).toMatchObject({ branchId: storeId, supplierId, status: "ordered", note: "before 9", estimateFils: 20 * 950 + 2 * 2500, orderedBy: manager.staffId, sentAt: null });
    expect(o.lines.map((l) => [l.itemId, l.qty, l.unitPrice])).toEqual([
      [milk, 20, 950],
      [cups, 2, 2500],
    ]);
    expect(o.waPhone).toBe("962791234567");
    expect(o.waText).toContain(`حليب ${run}: 20 لتر`);
    expect(o.waText).toContain(`كاسات ${run}: 2 كرتونة 50`);
    expect(o.waText).toContain("ملاحظة: before 9");
    expect(o.waText).toContain(`PO-${o.id}`);

    const list = await reorderList(storeId);
    expect(list.rows.find((r) => r.itemId === milk)).toBeUndefined();
    expect(list.onOrderCount).toBeGreaterThanOrEqual(2);

    expect((await markPurchaseSent(manager, o.id)).sentAt).not.toBeNull();
  });

  it("receiving against the order fills the delivery, keeps the supplier and records what was short", async () => {
    const [o] = await listPurchaseOrders({ branchId: storeId, status: "ordered" });
    const receipt = await receiveStock(manager, { branchId: storeId, supplierId: otherSupplier, purchaseOrderId: o.id, lines: [{ itemId: milk, qty: 15, unitPrice: 1000 }] });
    expect(receipt.supplierId).toBe(supplierId); // the order's supplier, whatever was sent
    const [after] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, o.id));
    expect(after).toMatchObject({ status: "received", receiptId: receipt.id, receivedBy: manager.staffId });
    const lines = await db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.orderId, o.id));
    expect(Object.fromEntries(lines.map((l) => [l.itemId, l.qtyReceived]))).toEqual({ [milk]: 15, [cups]: 0 });
    expect(await fails(receiveStock(manager, { branchId: storeId, purchaseOrderId: o.id, lines: [{ itemId: milk, qty: 1, unitPrice: 1000 }] }))).toBe("purchase_order_closed");
    expect(await fails(cancelPurchaseOrder(manager, o.id))).toBe("purchase_order_closed");
    // Still short of cups (nothing came): suggested again.
    expect(await suggested(cups)).toMatchObject({ onOrder: 0 });
  });

  it("a delivery without an order still works as before", async () => {
    const r = await receiveStock(manager, { branchId: storeId, supplierId: otherSupplier, lines: [{ itemId: cups, qty: 1, unitPrice: 2500 }] });
    const [row] = await db.select().from(stockReceipts).where(eq(stockReceipts.id, r.id));
    expect(row.supplierId).toBe(otherSupplier);
  });

  it("cancelling takes it off the way; only the branch's managers act, the owner follows", async () => {
    const o = await placePurchaseOrder(manager, { supplierId, lines: [{ itemId: cups, qty: 3 }] });
    expect((await suggested(cups))?.onOrder ?? 150).toBe(150);
    expect(await fails(cancelPurchaseOrder(otherManager, o.id))).toBe("wrong_branch");
    expect(await fails(receiveStock(otherManager, { branchId: otherStore, purchaseOrderId: o.id, lines: [{ itemId: cups, qty: 1, unitPrice: 1 }] }))).toBe("wrong_branch");
    expect(await fails(placePurchaseOrder(owner, { branchId: storeId, supplierId, lines: [{ itemId: cups, qty: 1 }] }))).toBe("owner_monitor_only");
    expect((await cancelPurchaseOrder(manager, o.id)).status).toBe("cancelled");
    expect(await suggested(cups)).toMatchObject({ onOrder: 0 });
    expect((await listPurchaseOrders({ branchId: null })).some((x) => x.id === o.id && x.status === "cancelled")).toBe(true);
  });

  it("refuses a supplier that's gone", async () => {
    await db.update(suppliers).set({ active: false }).where(eq(suppliers.id, otherSupplier));
    expect(await fails(placePurchaseOrder(manager, { supplierId: otherSupplier, lines: [{ itemId: cups, qty: 1 }] }))).toBe("supplier_not_found");
  });
});

describe("WhatsApp numbers", () => {
  it("turns local numbers into wa.me numbers", () => {
    expect(waNumber("0791234567")).toBe("962791234567");
    expect(waNumber("+962 79 123 4567")).toBe("962791234567");
    expect(waNumber("00962791234567")).toBe("962791234567");
    expect(waNumber("791234567")).toBe("962791234567");
    expect(waNumber("123")).toBeNull();
    expect(waNumber(null)).toBeNull();
  });
});
