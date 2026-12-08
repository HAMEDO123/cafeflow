/**
 * Guests paying the bill from the menu (test payment company): the payment lands on the order once,
 * with its tip, outside any drawer; a bill that shrank meanwhile keeps the rest as overpaid.
 */
import { eq, inArray } from "drizzle-orm";
import { createCipheriv, randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { db, getPool } from "@/db";
import { branches, onlinePayments, payments, products, staff } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { acceptRound, getOrder, pay, placeQrOrder, setStatus } from "@/server/orders";
import { cardCheckout, finishTestPayment, hyperPayNotification, onlinePayEnabled, onlinePaymentView, refreshOnlinePayment, startTablePayment } from "@/server/online-pay";
import { salesReport, salesBreakdown } from "@/server/reports";
import { closeShift, getOpenShift, openShift } from "@/server/shifts";
import { createTables } from "@/server/admin-tables";
import { businessDate } from "@/server/time";

let b: number;
let cashier: Actor, waiter: Actor, manager: Actor;
let P: { id: number; price: number };
let shiftId: number | null = null;
const code = async (p: Promise<unknown>) => ((await p.then(() => ({ code: "no error" }), (e) => e)) as { code?: string }).code;
const line = (qty = 1) => ({ productId: P.id, qty });
const table = async () => (await createTables({ branchId: b, labels: [`OP-${Math.random().toString(36).slice(2, 8)}`] }))[0];
const seated = async (qty = 2) => {
  const t = await table();
  const qr = await placeQrOrder({ token: t.token, items: [line(qty)], guestName: "سالم" });
  await acceptRound(waiter, qr.orderId, 1);
  return { t, qr };
};

beforeAll(async () => {
  const [store] = await db.select().from(branches).where(eq(branches.slug, "midtown"));
  b = store.id;
  const people = await db.select().from(staff);
  const id = (role: string) => people.find((p) => p.role === role && p.active)!.id;
  cashier = { staffId: id("cashier"), role: "cashier", branchId: b };
  waiter = { staffId: id("waiter"), role: "waiter", branchId: b };
  manager = { staffId: id("manager"), role: "manager", branchId: b };
  const [p] = await db.select().from(products).where(eq(products.nameEn, "Cold Brew Bottle"));
  P = { id: p.id, price: p.price };
  if (!(await getOpenShift(cashier.staffId))) shiftId = (await openShift(cashier, { openingCash: 0 })).id;
  process.env.ONLINE_PAY_PROVIDER = "test";
});
afterEach(() => {
  process.env.ONLINE_PAY_PROVIDER = "test";
  for (const k of ["HYPERPAY_ENTITY_ID", "HYPERPAY_ACCESS_TOKEN", "HYPERPAY_WEBHOOK_KEY", "HYPERPAY_MODE"]) delete process.env[k];
  vi.unstubAllGlobals();
});
afterAll(async () => {
  delete process.env.ONLINE_PAY_PROVIDER;
  if (shiftId) await closeShift(cashier, { shiftId, countedCash: 0 });
  await getPool().end();
});

describe("paying the bill from the phone", () => {
  it("is off until a payment company is set up", async () => {
    delete process.env.ONLINE_PAY_PROVIDER;
    expect(onlinePayEnabled()).toBe(false);
    const { t, qr } = await seated();
    expect(await code(startTablePayment(t.token, qr.session, 0))).toBe("online_pay_off");
  });

  it("pays the whole bill once, with the tip beside it, outside any drawer", async () => {
    const { t, qr } = await seated(2);
    const start = await startTablePayment(t.token, qr.session, 500);
    expect(start.url).toBe(`/pay/test/${start.id}`);
    const done = await finishTestPayment(start.id, true);
    expect(done.status).toBe("paid");
    const order = await getOrder(qr.orderId);
    expect(order.paymentStatus).toBe("paid");
    expect(order.paidTotal).toBe(P.price * 2);
    expect(order.payments).toHaveLength(1);
    expect(order.payments[0]).toMatchObject({ method: "online", amount: P.price * 2, tip: 500, shiftId: null, staffId: null });
    // the company saying "paid" twice changes nothing
    await finishTestPayment(start.id, true);
    expect((await getOrder(qr.orderId)).payments).toHaveLength(1);
    // nothing left to pay
    expect(await code(startTablePayment(t.token, qr.session, 0))).toBe("nothing_due");
  });

  it("only the phone holding the table can pay, and not while a round waits for the waiter", async () => {
    const { t, qr } = await seated();
    expect(await code(startTablePayment(t.token, "someone-else", 0))).toBe("table_busy");
    await placeQrOrder({ token: t.token, items: [line()], guest: qr.session });
    expect(await code(startTablePayment(t.token, qr.session, 0))).toBe("round_pending");
  });

  it("refuses a tip bigger than the bill", async () => {
    const { t, qr } = await seated(1);
    expect(await code(startTablePayment(t.token, qr.session, P.price + 10))).toBe("invalid_tip");
    expect(await code(startTablePayment(t.token, qr.session, -5))).toBe("invalid_tip");
  });

  it("a failed payment leaves the bill open", async () => {
    const { t, qr } = await seated();
    const start = await startTablePayment(t.token, qr.session, 0);
    expect((await finishTestPayment(start.id, false)).status).toBe("failed");
    const order = await getOrder(qr.orderId);
    expect(order.paidTotal).toBe(0);
    expect(order.payments).toHaveLength(0);
    // a late "paid" for a failed one does nothing
    expect((await finishTestPayment(start.id, true)).status).toBe("failed");
  });

  it("if the cashier took money meanwhile, only what is still owed lands; the rest is kept as overpaid", async () => {
    const { t, qr } = await seated(2);
    const start = await startTablePayment(t.token, qr.session, 0);
    await pay(cashier, qr.orderId, { method: "cash", amount: P.price });
    await finishTestPayment(start.id, true);
    const order = await getOrder(qr.orderId);
    expect(order.paidTotal).toBe(P.price * 2);
    expect(order.payments.map((p) => p.method).sort()).toEqual(["cash", "online"]);
    const [row] = await db.select().from(onlinePayments).where(eq(onlinePayments.id, start.id));
    expect(row.overpaid).toBe(P.price);
  });

  it("a served table that pays in full closes; reports count it as online with its tip, not as a cashier's", async () => {
    const { t, qr } = await seated(1);
    await setStatus(manager, qr.orderId, "ready");
    await setStatus(waiter, qr.orderId, "served");
    const start = await startTablePayment(t.token, qr.session, 250);
    await finishTestPayment(start.id, true);
    expect((await getOrder(qr.orderId)).status).toBe("closed");
    const day = businessDate();
    const report = await salesReport({ branchId: b, from: day, to: day });
    const online = report.byMethod.find((m) => m.method === "online")!;
    expect(online.payments).toBeGreaterThanOrEqual(1);
    expect(online.tips).toBeGreaterThanOrEqual(250);
    const extra = await salesBreakdown({ branchId: b, from: day, to: day });
    const mine = await db.select({ id: payments.id }).from(payments).where(inArray(payments.orderId, [qr.orderId]));
    expect(mine).toHaveLength(1);
    expect(extra.byCashier.some((c) => c.staffId === null)).toBe(false);
  });
});

describe("paying through HyperPay", () => {
  type Call = { url: string; method: string; body: string; auth: string };
  let calls: Call[] = [];
  /** HyperPay's test server, played here: each answer in turn (a function sees the request). */
  const hyperpay = (...answers: Array<Record<string, unknown> | ((c: Call) => Record<string, unknown>)>) => {
    calls = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      const c: Call = { url: String(url), method: init.method ?? "GET", body: init.body ? String(init.body) : "", auth: new Headers(init.headers).get("authorization") ?? "" };
      calls.push(c);
      const a = answers.shift();
      if (!a) throw new Error("no more answers");
      return new Response(JSON.stringify(typeof a === "function" ? a(c) : a), { status: 200, headers: { "content-type": "application/json" } });
    });
  };
  const on = () => {
    process.env.ONLINE_PAY_PROVIDER = "hyperpay";
    process.env.HYPERPAY_ENTITY_ID = "entity-1";
    process.env.HYPERPAY_ACCESS_TOKEN = "token-1";
  };
  const created = { id: "CHK-1", result: { code: "000.200.100", description: "successfully created checkout" } };
  const status = (code: string, amount: string, ref: string) => ({ id: "PAY-9", amount, currency: "JOD", merchantTransactionId: ref, result: { code } });
  const row = async (id: string) => (await db.select().from(onlinePayments).where(eq(onlinePayments.id, id)))[0];
  const jd = (fils: number) => (fils / 1000).toFixed(2);

  it("is off without HyperPay's keys", async () => {
    process.env.ONLINE_PAY_PROVIDER = "hyperpay";
    expect(onlinePayEnabled()).toBe(false);
    on();
    expect(onlinePayEnabled()).toBe(true);
  });

  it("opens a checkout for the bill plus tip in JOD, rounded up to 10 fils (the extra is tip)", async () => {
    on();
    const { t, qr } = await seated(1);
    hyperpay(created);
    const start = await startTablePayment(t.token, qr.session, 5);
    expect(start.url).toBe(`/pay/card/${start.id}`);
    expect(calls[0].url).toBe("https://eu-test.oppwa.com/v1/checkouts");
    expect(calls[0].auth).toBe("Bearer token-1");
    const total = Math.ceil((P.price + 5) / 10) * 10;
    expect(Object.fromEntries(new URLSearchParams(calls[0].body))).toMatchObject({ entityId: "entity-1", amount: jd(total), currency: "JOD", paymentType: "DB", merchantTransactionId: start.id });
    expect(await row(start.id)).toMatchObject({ provider: "hyperpay", providerRef: "CHK-1", amount: P.price, tip: total - P.price, status: "pending" });
    const page = await cardCheckout(start.id);
    expect(page?.scriptUrl).toBe("https://eu-test.oppwa.com/v1/paymentWidgets.js?checkoutId=CHK-1");
    expect(page?.brands).toBe("VISA MASTER");
  });

  it("lands the payment once HyperPay says paid, for exactly that amount", async () => {
    on();
    const { t, qr } = await seated(2);
    hyperpay(created);
    const start = await startTablePayment(t.token, qr.session, 0);
    const amount = jd(P.price * 2);
    let asked = "";
    hyperpay(status("000.200.000", amount, start.id), (c) => {
      asked = c.url;
      return status("000.100.110", amount, start.id);
    });
    await refreshOnlinePayment(start.id, true);
    expect((await row(start.id)).status).toBe("pending");
    await refreshOnlinePayment(start.id, true);
    expect(asked).toBe("https://eu-test.oppwa.com/v1/checkouts/CHK-1/payment?entityId=entity-1");
    expect((await onlinePaymentView(start.id)).status).toBe("paid");
    expect(await row(start.id)).toMatchObject({ providerRef: "PAY-9" });
    const order = await getOrder(qr.orderId);
    expect(order.paymentStatus).toBe("paid");
    expect(order.payments).toHaveLength(1);
    expect(order.payments[0]).toMatchObject({ method: "online", amount: P.price * 2 });
    // asking again neither asks HyperPay nor pays twice
    hyperpay();
    await refreshOnlinePayment(start.id, true);
    expect(calls).toHaveLength(0);
    expect((await getOrder(qr.orderId)).payments).toHaveLength(1);
  });

  it("a declined card closes the payment and leaves the bill open", async () => {
    on();
    const { t, qr } = await seated(1);
    hyperpay(created);
    const start = await startTablePayment(t.token, qr.session, 0);
    hyperpay(status("800.100.151", jd(P.price), start.id));
    await refreshOnlinePayment(start.id, true);
    expect((await row(start.id)).status).toBe("failed");
    expect((await getOrder(qr.orderId)).paidTotal).toBe(0);
    expect(await cardCheckout(start.id)).toMatchObject({ scriptUrl: null });
  });

  it("a 'paid' for a different amount or another payment never lands", async () => {
    on();
    const { t, qr } = await seated(1);
    hyperpay(created);
    const start = await startTablePayment(t.token, qr.session, 0);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    hyperpay(status("000.000.000", "0.01", start.id), status("000.000.000", jd(P.price), "someone-else"));
    await refreshOnlinePayment(start.id, true);
    await refreshOnlinePayment(start.id, true);
    err.mockRestore();
    expect((await row(start.id)).status).toBe("pending");
    expect((await getOrder(qr.orderId)).paidTotal).toBe(0);
  });

  it("if HyperPay won't open a checkout the guest is told to pay the cashier", async () => {
    on();
    const { t, qr } = await seated(1);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    hyperpay({ result: { code: "800.900.300", description: "user authorization failed" } });
    expect(await code(startTablePayment(t.token, qr.session, 0))).toBe("pay_unavailable");
    err.mockRestore();
    const rows = await db.select().from(onlinePayments).where(eq(onlinePayments.orderId, qr.orderId));
    expect(rows.map((r) => r.status)).toEqual(["failed"]);
  });

  it("HyperPay's encrypted notification lands the payment; anything not sealed with our key is refused", async () => {
    on();
    const key = randomBytes(32).toString("hex");
    const { t, qr } = await seated(1);
    hyperpay(created);
    const start = await startTablePayment(t.token, qr.session, 0);
    const seal = (k: string, payload: unknown) => {
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", Buffer.from(k, "hex"), iv);
      const body = Buffer.concat([c.update(JSON.stringify(payload), "utf8"), c.final()]).toString("hex");
      return [body, iv.toString("hex"), c.getAuthTag().toString("hex")] as const;
    };
    const note = { type: "PAYMENT", payload: status("000.000.000", jd(P.price), start.id) };
    // off until the key is set
    expect(await code(hyperPayNotification(...seal(key, note)))).toBe("webhook_not_found");
    process.env.HYPERPAY_WEBHOOK_KEY = key;
    expect(await code(hyperPayNotification(...seal(randomBytes(32).toString("hex"), note)))).toBe("bad_notification");
    expect((await row(start.id)).status).toBe("pending");
    await hyperPayNotification(...seal(key, note));
    expect((await row(start.id)).status).toBe("paid");
    await hyperPayNotification(...seal(key, note));
    expect((await getOrder(qr.orderId)).payments).toHaveLength(1);
  });
});
