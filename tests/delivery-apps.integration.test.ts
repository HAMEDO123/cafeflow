/**
 * Delivery-app orders (Talabat, Careem) rung up at the till: only for apps switched on in Settings,
 * with the app's order number (never twice), paid "through the app" outside the drawer, and reported
 * per app with its commission.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, getPool } from "@/db";
import { branches, products, staff } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { AppError } from "@/server/errors";
import { getOrder, pay } from "@/server/orders";
import { checkout } from "@/server/pos-orders";
import { salesReport } from "@/server/reports";
import { getSettings, setSetting } from "@/server/settings";
import { closeShift, getOpenShift, openShift, shiftSummary } from "@/server/shifts";
import { businessDate } from "@/server/time";

let cashier: Actor;
let b: number;
let P: { id: number; price: number };
let shiftId: number;
let openedHere = false;
const ref = () => `#${Math.floor(Math.random() * 1e9)}`;
const line = (qty = 1) => ({ productId: P.id, qty });

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof AppError) return err.code;
    throw err;
  }
  return "no error";
}

const apps = (talabat: boolean, careem = false) =>
  setSetting("delivery_apps", { talabat: { enabled: talabat, commissionPct: 20 }, careem: { enabled: careem, commissionPct: 15 } });

beforeAll(async () => {
  const [store] = await db.select().from(branches).where(eq(branches.slug, "midtown"));
  b = store.id;
  const c = (await db.select().from(staff)).find((p) => p.role === "cashier" && p.active)!;
  cashier = { staffId: c.id, role: "cashier", branchId: b };
  const [p] = await db.select().from(products).where(eq(products.nameEn, "Cold Brew Bottle"));
  P = { id: p.id, price: p.price };
  const open = await getOpenShift(cashier.staffId);
  if (open) shiftId = open.id;
  else {
    shiftId = (await openShift(cashier, { openingCash: 0 })).id;
    openedHere = true;
  }
});

afterAll(async () => {
  await setSetting("delivery_apps", { talabat: { enabled: false, commissionPct: 0 }, careem: { enabled: false, commissionPct: 0 } });
  if (openedHere) await closeShift(cashier, { shiftId, countedCash: 0 });
  await getPool().end();
});

describe("delivery-app orders at the till", () => {
  it("are off until the app is switched on in Settings", async () => {
    await apps(false);
    expect((await getSettings()).deliveryApps.talabat.enabled).toBe(false);
    expect(await code(checkout(cashier, { type: "delivery", deliveryApp: "talabat", externalRef: ref(), items: [line()] }))).toBe("app_off");
  });

  it("need the app's order number, take no table, and keep the number without '#'", async () => {
    await apps(true);
    expect(await code(checkout(cashier, { type: "delivery", deliveryApp: "talabat", items: [line()] }))).toBe("app_ref_required");
    expect(await code(checkout(cashier, { type: "delivery", items: [line()], externalRef: "55" }))).toBe("app_ref_required");
    expect(await code(checkout(cashier, { type: "delivery", deliveryApp: "careem", externalRef: ref(), items: [line()] }))).toBe("app_off");
    expect(await code(checkout(cashier, { type: "takeaway", deliveryApp: "talabat", externalRef: "1", items: [line()] }))).toBe("invalid_input");
    const r = ref();
    const order = await checkout(cashier, { type: "delivery", deliveryApp: "talabat", externalRef: r, items: [line()] });
    expect(order).toMatchObject({ type: "delivery", deliveryApp: "talabat", externalRef: r.slice(1), tableId: null, status: "accepted" });
  });

  it("can't be rung up twice with the same app number", async () => {
    await apps(true);
    const r = ref();
    const first = await checkout(cashier, { type: "delivery", deliveryApp: "talabat", externalRef: r, items: [line()] });
    expect(await code(checkout(cashier, { type: "delivery", deliveryApp: "talabat", externalRef: r.slice(1), items: [line()] }))).toBe("app_order_exists");
    // a cancelled one frees the number
    const { setStatus } = await import("@/server/orders");
    const m = (await db.select().from(staff)).find((p) => p.role === "manager" && p.active)!;
    await setStatus({ staffId: m.id, role: "manager", branchId: b }, first.id, "cancelled");
    await checkout(cashier, { type: "delivery", deliveryApp: "talabat", externalRef: r, items: [line()] });
  });

  it("are paid through the app, outside the drawer, and close; other orders can't be paid that way", async () => {
    await apps(true);
    const before = await shiftSummary(shiftId);
    const order = await checkout(cashier, { type: "delivery", deliveryApp: "talabat", externalRef: ref(), items: [line(2)] });
    expect(await code(pay(cashier, order.id, { method: "cash", close: true }))).toBe("app_payment_mismatch");
    const paid = await pay(cashier, order.id, { method: "app", close: true });
    expect(paid.payment).toMatchObject({ method: "app", amount: P.price * 2 });
    const after = await getOrder(order.id);
    expect(after.status).toBe("closed");
    expect(after.paymentStatus).toBe("paid");
    const summary = await shiftSummary(shiftId);
    expect(summary.expectedCash).toBe(before.expectedCash);
    expect(summary.byMethod.app - before.byMethod.app).toBe(P.price * 2);

    const takeaway = await checkout(cashier, { type: "takeaway", items: [line()] });
    expect(await code(pay(cashier, takeaway.id, { method: "app", close: true }))).toBe("app_payment_mismatch");
    await pay(cashier, takeaway.id, { method: "cash", close: true });
  });

  it("are reported per app, with the app's commission and what the café keeps", async () => {
    await apps(true, true);
    const day = businessDate();
    const before = await salesReport({ branchId: b, from: day, to: day });
    const was = before.byApp.find((a) => a.app === "careem")!;
    const order = await checkout(cashier, { type: "delivery", deliveryApp: "careem", externalRef: ref(), items: [line()] });
    await pay(cashier, order.id, { method: "app", close: true });
    const report = await salesReport({ branchId: b, from: day, to: day });
    const careem = report.byApp.find((a) => a.app === "careem")!;
    expect(careem.orders - was.orders).toBe(1);
    expect(careem.sales - was.sales).toBe(P.price);
    expect(careem.commissionPct).toBe(15);
    expect(careem.commission).toBe(Math.round((careem.sales * 15) / 100));
    expect(careem.net).toBe(careem.sales - careem.commission);
    expect(report.byMethod.find((m) => m.method === "app")!.amount).toBeGreaterThanOrEqual(P.price);
    // an app that is off and sold nothing isn't listed
    await apps(false, false);
    const quiet = await salesReport({ branchId: b, from: "2001-01-01", to: "2001-01-01" });
    expect(quiet.byApp).toEqual([]);
  });
});
