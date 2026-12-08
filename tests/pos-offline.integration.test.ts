/**
 * Offline till (src/server/pos-offline.ts + insertOfflineSale in orders.ts) against the seeded
 * cafeflow_test database: the offline pass, uploading a sale, sending it twice (one after the other
 * and at the same moment), the till's price standing when the menu changed, a wrong clock, and a
 * sale uploaded after its shift was closed.
 */
import { constants, createPublicKey, publicEncrypt, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, getPool } from "@/db";
import { branches, orderItems, orders, payments, posApprovals, products, refunds, shifts, staff } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { AppError } from "@/server/errors";
import { createPosOrder, pay } from "@/server/orders";
import { checkout } from "@/server/pos-orders";
import { issueOfflinePass, readOfflinePass, syncOfflineRefund, syncOfflineSale, type OfflineSaleBody } from "@/server/pos-offline";
import { getPosOrder } from "@/server/pos-orders";
import { computeLine, loadPricingProducts } from "@/server/pricing";
import { closeShift, getOpenShift, openShift, shiftSummary } from "@/server/shifts";
import { businessDate } from "@/server/time";

let cashier: Actor;
let manager: Actor;
let midtown: number;
let line: OfflineSaleBody["lines"][number];
let shiftId: number;
let pass: string;
let pinKey: string;

/** What the till does with a PIN typed offline: only the server can read it. */
const seal = (pin: string, action: string, nonce = randomUUID()) =>
  publicEncrypt({ key: createPublicKey({ key: Buffer.from(pinKey, "base64"), format: "der", type: "spki" }), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(JSON.stringify({ pin, nonce, action }))).toString("base64");

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof AppError) return err.code;
    throw err;
  }
  throw new Error("expected an AppError");
}

const sale = (over: Partial<OfflineSaleBody> = {}): OfflineSaleBody => ({
  pass,
  clientId: randomUUID(),
  localNumber: "A-1",
  soldAt: new Date().toISOString(),
  note: null,
  lines: [line],
  payment: { method: "cash", tendered: line.unitPrice * line.qty + 1000 },
  ...over,
});

beforeAll(async () => {
  const [b] = await db.select().from(branches).where(eq(branches.slug, "midtown"));
  midtown = b.id;
  const people = await db.select().from(staff);
  const c = people.find((p) => p.role === "cashier")!;
  cashier = { staffId: c.id, role: "cashier", branchId: midtown };
  manager = { staffId: people.find((p) => p.role === "manager")!.id, role: "manager", branchId: midtown };
  const [bottle] = await db.select().from(products).where(eq(products.nameEn, "Cold Brew Bottle"));
  const priced = computeLine((await loadPricingProducts([bottle.id])).get(bottle.id), { productId: bottle.id, qty: 2 }, midtown);
  line = { productId: bottle.id, sizeId: null, optionIds: [], qty: 2, note: null, unitPrice: priced.unitPrice, nameAr: priced.nameAr, nameEn: priced.nameEn, size: priced.size, options: priced.options };
  const open = await getOpenShift(cashier.staffId);
  if (open) await closeShift(cashier, { shiftId: open.id, countedCash: 0 });
});

afterAll(async () => {
  const open = await getOpenShift(cashier.staffId);
  if (open) await closeShift(cashier, { shiftId: open.id, countedCash: 0 });
  await getPool().end();
});

describe("offline pass", () => {
  it("is issued only while a counter shift is open, and can't be forged", async () => {
    expect(await issueOfflinePass(cashier)).toBeNull();
    const drive = await db.insert(shifts).values({ branchId: midtown, staffId: cashier.staffId, openingCash: 0, kind: "drive" }).returning();
    expect(await issueOfflinePass(cashier)).toBeNull();
    await db.delete(shifts).where(eq(shifts.id, drive[0].id));

    shiftId = (await openShift(cashier, { openingCash: 5000 })).id;
    const issued = (await issueOfflinePass(cashier))!;
    expect(issued.shiftId).toBe(shiftId);
    pass = issued.token;
    pinKey = issued.pinKey;
    expect(await readOfflinePass(pass)).toEqual({ staffId: cashier.staffId, shiftId, branchId: midtown, role: "cashier" });
    const [head, body, sig] = pass.split(".");
    expect(await code(readOfflinePass(`${head}.${body}.${sig.slice(0, -2)}xx`))).toBe("offline_pass_invalid");
  });
});

describe("uploading a sale", () => {
  it("records a paid, closed takeaway order in the shift, already made", async () => {
    const body = sale({ localNumber: "A-7" });
    const res = await syncOfflineSale(body);
    expect(res.duplicate).toBe(false);
    expect(res.orderId).toBe(body.clientId);

    const [o] = await db.select().from(orders).where(eq(orders.id, res.orderId));
    const total = line.unitPrice * line.qty;
    expect(o).toMatchObject({ status: "closed", type: "takeaway", source: "pos", total, paidTotal: total, paymentStatus: "paid", createdBy: cashier.staffId, number: res.number, businessDate: businessDate() });
    expect(o.offline?.number).toBe("A-7");
    expect(o.offline?.priceChanged).toBeUndefined();

    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, o.id));
    expect(items).toHaveLength(1);
    expect(items[0].preparedAt).not.toBeNull();
    expect(items[0].paid).toBe(true);

    const [p] = await db.select().from(payments).where(eq(payments.orderId, o.id));
    expect(p).toMatchObject({ shiftId, method: "cash", amount: total, tendered: total + 1000, change: 1000 });
    expect((await shiftSummary(shiftId)).expectedCash).toBe(5000 + total);
  });

  it("records a sale sent twice only once", async () => {
    const body = sale();
    const first = await syncOfflineSale(body);
    const again = await syncOfflineSale(body);
    expect(again).toEqual({ ...first, duplicate: true });
    expect(await db.select().from(payments).where(eq(payments.orderId, body.clientId))).toHaveLength(1);
  });

  it("records a sale sent twice at the same moment only once", async () => {
    const body = sale();
    const results = await Promise.all([syncOfflineSale(body), syncOfflineSale(body), syncOfflineSale(body)]);
    expect(new Set(results.map((r) => r.number)).size).toBe(1);
    expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
    expect(await db.select().from(orders).where(eq(orders.id, body.clientId))).toHaveLength(1);
    expect(await db.select().from(payments).where(eq(payments.orderId, body.clientId))).toHaveLength(1);
  });

  it("keeps the till's price when the menu differs, and lists it", async () => {
    const cheap = { ...line, unitPrice: line.unitPrice - 100 };
    const res = await syncOfflineSale(sale({ lines: [cheap], payment: { method: "card" } }));
    const [o] = await db.select().from(orders).where(eq(orders.id, res.orderId));
    expect(o.total).toBe(cheap.unitPrice * cheap.qty);
    expect(o.offline?.priceChanged).toEqual([{ productId: line.productId, nameEn: line.nameEn, sold: cheap.unitPrice, menu: line.unitPrice }]);
    const [p] = await db.select().from(payments).where(eq(payments.orderId, o.id));
    expect(p).toMatchObject({ method: "card", tendered: o.total, change: 0 });
  });

  it("keeps a wrong clock inside the shift", async () => {
    const future = await syncOfflineSale(sale({ soldAt: new Date(Date.now() + 3 * 3600_000).toISOString() }));
    const [f] = await db.select().from(orders).where(eq(orders.id, future.orderId));
    expect(f.createdAt.getTime()).toBeLessThanOrEqual(Date.now());

    const [shift] = await db.select().from(shifts).where(eq(shifts.id, shiftId));
    const past = await syncOfflineSale(sale({ soldAt: new Date(shift.openedAt.getTime() - 3600_000).toISOString() }));
    const [p] = await db.select().from(orders).where(eq(orders.id, past.orderId));
    expect(p.createdAt.getTime()).toBe(shift.openedAt.getTime());
  });

  it("refuses a sale id that belongs to someone else's order", async () => {
    const theirs = await createPosOrder(manager, { type: "takeaway", items: [{ productId: line.productId, qty: 1 }] });
    expect(await code(syncOfflineSale(sale({ clientId: theirs.id })))).toBe("offline_id_taken");
    expect(await db.select().from(payments).where(eq(payments.orderId, theirs.id))).toHaveLength(0);
  });
});

describe("the online try reached the server, only its reply was lost", () => {
  it("checkout with the same id gives back the same order", async () => {
    const id = randomUUID();
    const first = await checkout(cashier, { type: "takeaway", items: [{ productId: line.productId, qty: 2 }], clientId: id });
    const again = await checkout(cashier, { type: "takeaway", items: [{ productId: line.productId, qty: 2 }], clientId: id });
    expect(first.id).toBe(id);
    expect(again.id).toBe(id);
    expect(again.number).toBe(first.number);
    expect(await db.select().from(orderItems).where(eq(orderItems.orderId, id))).toHaveLength(1);
    expect(await code(checkout(manager, { type: "takeaway", items: [{ productId: line.productId, qty: 1 }], clientId: id }))).toBe("order_id_taken");
  });

  it("pays and closes that order instead of recording the sale twice", async () => {
    const id = randomUUID();
    const online = await checkout(cashier, { type: "takeaway", items: [{ productId: line.productId, qty: 2 }], clientId: id });
    const res = await syncOfflineSale(sale({ clientId: id, localNumber: "A-9" }));
    expect(res).toEqual({ orderId: id, number: online.number, duplicate: false });
    const [o] = await db.select().from(orders).where(eq(orders.id, id));
    expect(o).toMatchObject({ status: "closed", paymentStatus: "paid", paidTotal: online.total });
    expect(o.offline).toMatchObject({ number: "A-9", adopted: true });
    expect(await db.select().from(payments).where(eq(payments.orderId, id))).toHaveLength(1);
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, id));
    expect(items.every((i) => i.paid && i.preparedAt !== null)).toBe(true);
    // and sending it once more changes nothing
    expect((await syncOfflineSale(sale({ clientId: id }))).duplicate).toBe(true);
    expect(await db.select().from(payments).where(eq(payments.orderId, id))).toHaveLength(1);
  });

  it("leaves an order already paid at the till alone", async () => {
    const id = randomUUID();
    const online = await checkout(cashier, { type: "takeaway", items: [{ productId: line.productId, qty: 1 }], clientId: id });
    await pay(cashier, id, { method: "card", close: true });
    expect((await syncOfflineSale(sale({ clientId: id }))).duplicate).toBe(true);
    expect(await db.select().from(payments).where(eq(payments.orderId, online.id))).toHaveLength(1);
  });
});

describe("discounts and refunds made offline", () => {
  it("applies a discount a manager approved with their PIN typed offline", async () => {
    const res = await syncOfflineSale(sale({ discounts: { lines: [], order: { kind: "percent", value: 10 } }, approval: { pin: seal("8642", "discount") } }));
    const [o] = await db.select().from(orders).where(eq(orders.id, res.orderId));
    const gross = line.unitPrice * line.qty;
    expect(o.discount).toBe(Math.round(gross / 10));
    expect(o.total).toBe(gross - o.discount);
    const [p] = await db.select().from(payments).where(eq(payments.orderId, o.id));
    expect(p.amount).toBe(o.total);
    const [a] = await db.select().from(posApprovals).where(eq(posApprovals.orderId, o.id));
    expect(a).toMatchObject({ action: "discount", managerId: manager.staffId, amount: o.discount });
    expect(a.details).toMatchObject({ offline: true, approved: true, how: "pin" });
    expect((await getPosOrder(o.id)).approvalIssues).toHaveLength(0);
  });

  it("still records a discount with a wrong PIN, flagged on the order", async () => {
    const res = await syncOfflineSale(sale({ discounts: { lines: [{ index: 0, kind: "amount", value: 500 }], order: null }, approval: { pin: seal("1234", "discount") } }));
    const [o] = await db.select().from(orders).where(eq(orders.id, res.orderId));
    expect(o.discount).toBe(500);
    const issues = (await getPosOrder(o.id)).approvalIssues;
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ action: "discount", amount: 500, how: "pin" });
  });

  it("doesn't accept the same typed PIN twice, nor one typed for something else", async () => {
    const sealed = seal("8642", "discount");
    const first = await syncOfflineSale(sale({ discounts: { lines: [], order: { kind: "amount", value: 100 } }, approval: { pin: sealed } }));
    const copied = await syncOfflineSale(sale({ discounts: { lines: [], order: { kind: "amount", value: 100 } }, approval: { pin: sealed } }));
    const other = await syncOfflineSale(sale({ discounts: { lines: [], order: { kind: "amount", value: 100 } }, approval: { pin: seal("8642", "refund") } }));
    expect((await getPosOrder(first.orderId)).approvalIssues).toHaveLength(0);
    expect((await getPosOrder(copied.orderId)).approvalIssues).toHaveLength(1);
    expect((await getPosOrder(other.orderId)).approvalIssues).toHaveLength(1);
  });

  it("refunds an item of a sale made offline, by its position, once", async () => {
    const two = { ...line, qty: 1 };
    const s = await syncOfflineSale(sale({ lines: [two, { ...two, unitPrice: two.unitPrice }], payment: { method: "cash" } }));
    const cashBefore = (await shiftSummary(shiftId)).expectedCash;
    const body = { pass, clientId: randomUUID(), orderId: s.orderId, lineIndexes: [1], reason: "spilled", at: new Date().toISOString(), approval: { pin: seal("8642", "refund") } };
    const r = await syncOfflineRefund(body);
    expect(r).toMatchObject({ orderId: s.orderId, amount: two.unitPrice, duplicate: false });
    expect((await syncOfflineRefund(body)).duplicate).toBe(true);
    expect(await db.select().from(refunds).where(eq(refunds.orderId, s.orderId))).toHaveLength(1);
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, s.orderId)).orderBy(orderItems.id);
    expect(items.map((i) => i.status)).toEqual(["accepted", "void"]);
    expect((await shiftSummary(shiftId)).expectedCash).toBe(cashBefore - two.unitPrice);
    const [a] = await db.select().from(posApprovals).where(and(eq(posApprovals.orderId, s.orderId), eq(posApprovals.action, "refund")));
    expect(a.details).toMatchObject({ offline: true, approved: true });
  });

  it("records a refund given with no approval, flagged", async () => {
    const online = await checkout(cashier, { type: "takeaway", items: [{ productId: line.productId, qty: 1 }], clientId: randomUUID() });
    await pay(cashier, online.id, { method: "cash", close: true });
    const r = await syncOfflineRefund({ pass, clientId: randomUUID(), orderId: online.id, amount: 300, reason: null, at: new Date().toISOString(), approval: null });
    expect(r.amount).toBe(300);
    expect((await getPosOrder(online.id)).approvalIssues).toEqual([expect.objectContaining({ action: "refund", amount: 300, how: "none" })]);
  });
});

describe("after the shift was closed", () => {
  it("adds the offline cash to what the drawer should have held", async () => {
    const before = await shiftSummary(shiftId);
    const counted = before.expectedCash + line.unitPrice * line.qty; // the drawer also holds the sale not uploaded yet
    const closed = await closeShift(cashier, { shiftId, countedCash: counted });
    expect(closed.difference).toBe(line.unitPrice * line.qty);

    await syncOfflineSale(sale({ soldAt: new Date(Date.now() - 60_000).toISOString() }));
    const after = await shiftSummary(shiftId);
    expect(after.shift.expectedCash).toBe(counted);
    expect(after.difference).toBe(0);
  });

  it("takes an offline cash refund off what the drawer should have held", async () => {
    const s2 = await syncOfflineSale(sale({ payment: { method: "cash" } }));
    const before = (await shiftSummary(shiftId)).shift.expectedCash!;
    await syncOfflineRefund({ pass, clientId: randomUUID(), orderId: s2.orderId, amount: 200, reason: null, at: new Date().toISOString(), approval: { pin: seal("8642", "refund") } });
    expect((await shiftSummary(shiftId)).shift.expectedCash).toBe(before - 200);
  });

  it("still uploads with the old pass, and refuses a sale older than the pass allows", async () => {
    expect((await syncOfflineSale(sale())).duplicate).toBe(false);
    expect(await code(syncOfflineSale(sale({ soldAt: new Date(Date.now() - 8 * 24 * 3600_000).toISOString() })))).toBe("offline_too_old");
  });
});
