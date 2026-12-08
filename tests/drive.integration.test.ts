/**
 * Drive-thru: one code per branch, a number per order, each phone sees its own order only,
 * accept -> make -> pay -> hand over (cafeflow_test).
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import { branches, driveGuests, orders, productSizes, products, staff } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { createTables } from "@/server/admin-tables";
import { barBoard } from "@/server/bar";
import { subscribe, type StampedEvent } from "@/server/bus";
import { driveBoard, setDriveOpen, updateDrive } from "@/server/drive";
import { acceptRound, createPosOrder, getDriveView, getOrder, isDriveGuest, listOrders, markPrepared, pay, placeDriveOrder, placeQrOrder, refund, rejectRound, setStatus } from "@/server/orders";
import { salesBreakdown, salesReport } from "@/server/reports";
import { closeShift, getDriveTill, getOpenShift, openShift } from "@/server/shifts";
import { businessDate } from "@/server/time";

const run = Date.now().toString(36);
const fails = async (p: Promise<unknown>) => ((await p.then(() => ({ code: "no error" }), (e) => e)) as { code?: string }).code;
const branch = async (id: number) => (await db.select().from(branches).where(eq(branches.id, id)))[0];
let b1: number, b2: number, kitchen: number;
let t1: string, t2: string;
let cashier: Actor, cashier2: Actor, waiter: Actor, barista: Actor;
const items: { productId: number; sizeId: number }[] = [];
const line = (n = 1) => items.slice(0, n).map((i) => ({ ...i, qty: 1, optionIds: [] }));
const person = async (role: "barista" | "waiter" | "cashier", branchId: number): Promise<Actor> => {
  const [s] = await db.insert(staff).values({ name: `${role} d${run} ${branchId}`, role, branchId }).returning();
  return { staffId: s.id, role, branchId };
};
const order = (guest = randomUUID(), token = t1, n = 1, carInfo: string | null = "بيضا 1") => placeDriveOrder({ token, guest, items: line(n), carInfo }).then((o) => ({ ...o, guest }));
const accepted = async (n = 1) => {
  const o = await order(undefined, undefined, n);
  await acceptRound(cashier, o.orderId, 1);
  return o;
};
const payAll = async (id: string, actor = cashier) => {
  const { total } = await getOrder(id);
  return pay(actor, id, { method: "cash", amount: total, tendered: total, close: true });
};

beforeAll(async () => {
  const stores = await db.select().from(branches).where(eq(branches.kind, "store")).orderBy(branches.id).limit(2);
  [b1, b2] = stores.map((b) => b.id);
  kitchen = (await db.select().from(branches).where(eq(branches.kind, "kitchen")))[0].id;
  cashier = await person("cashier", b1);
  cashier2 = await person("cashier", b2);
  waiter = await person("waiter", b1);
  barista = await person("barista", b1);
  const rows = await db.select({ productId: products.id, sizeId: productSizes.id }).from(products).innerJoin(productSizes, eq(productSizes.productId, products.id)).orderBy(products.id).limit(60);
  const [table] = await createTables({ branchId: b1, labels: [`D${run}`] });
  for (const r of rows) {
    if (items.length === 2) break;
    if (items.some((i) => i.productId === r.productId)) continue;
    const ok = await placeQrOrder({ token: table.token, items: [{ ...r, qty: 1, optionIds: [] }], guest: (await db.query.tables.findFirst({ where: (t, { eq: is }) => is(t.id, table.id) }))?.sessionId ?? null }).catch(() => null);
    if (!ok) continue;
    items.push(r);
    await rejectRound(waiter, ok.orderId, ok.round, "setup");
  }
  expect(items).toHaveLength(2);
  expect(await fails(createPosOrder(cashier, { type: "drive_thru", items: line() }))).toBe("drive_off");
  t1 = (await updateDrive(b1, { active: true })).driveToken!;
  t2 = (await updateDrive(b2, { active: true })).driveToken!;
  // Each branch's cashier here is at the drive-thru window (its own till).
  await openShift(cashier, { openingCash: 0, kind: "drive" });
  await openShift(cashier2, { openingCash: 0, kind: "drive" });
});

describe("the code", () => {
  it("one per branch, kept when switched off and on, new only when asked", async () => {
    expect(t1).toMatch(/^[\w-]{16}$/);
    expect(t1).not.toBe(t2);
    expect((await updateDrive(b2, { active: false })).driveToken).toBe(t2);
    expect((await getDriveView(t2, null)).open).toBe(false);
    expect((await updateDrive(b2, { active: true })).driveToken).toBe(t2);
    const fresh = (await updateDrive(b2, { regenerateToken: true })).driveToken!;
    expect(fresh).not.toBe(t2);
    expect(await fails(getDriveView(t2, null))).toBe("drive_not_found");
    t2 = fresh;
  });

  it("an unknown or empty code orders nothing; the bakery has none", async () => {
    for (const bad of ["", "nope", `${t1}x`]) expect(await fails(order(undefined, bad))).toBe("drive_not_found");
    expect(await fails(updateDrive(kitchen, { active: true }))).toBe("invalid_input");
  });
});

describe("numbers", () => {
  it("count up per branch and don't repeat when many order at once", async () => {
    const [a, b] = [await order(), await order()];
    expect(b.driveNumber).toBe(a.driveNumber + 1);
    const many = await Promise.all(Array.from({ length: 8 }, () => order()));
    expect(new Set(many.map((o) => o.driveNumber)).size).toBe(8);
    const first = await order(undefined, t2);
    expect(first.driveNumber).toBe(1);
    expect((await getOrder(first.orderId)).branchId).toBe(b2);
    for (const o of [a, b, ...many, first]) await rejectRound(o === first ? cashier2 : cashier, o.orderId, 1);
  });

  it("the order is the branch's, without a table, and keeps the car", async () => {
    const o = await order(undefined, undefined, 2, "  بيضا 345  ");
    expect(await getOrder(o.orderId)).toMatchObject({ branchId: b1, tableId: null, type: "drive_thru", source: "qr", status: "pending", carInfo: "بيضا 345", driveNumber: o.driveNumber });
    await rejectRound(cashier, o.orderId, 1);
  });
});

describe("each phone", () => {
  it("sees its own order only, and the phone's id never reaches staff", async () => {
    const [a, b] = [await order(), await order()];
    expect((await getDriveView(t1, a.guest)).order?.id).toBe(a.orderId);
    expect((await getDriveView(t1, b.guest)).order?.id).toBe(b.orderId);
    expect((await getDriveView(t1, null)).order).toBeNull();
    expect((await getDriveView(t2, a.guest)).order).toBeNull();
    expect(await isDriveGuest(a.orderId, a.guest)).toBe(true);
    expect(await isDriveGuest(a.orderId, b.guest)).toBe(false);
    const seen = JSON.stringify([await listOrders({ branchId: b1 }), await getOrder(a.orderId), (await getDriveView(t1, a.guest)).order, await driveBoard(await branch(b1))]);
    expect(seen).not.toContain(a.guest);
    expect((await getDriveView(t1, a.guest)).order).not.toHaveProperty("createdBy");
    for (const o of [a, b]) await rejectRound(cashier, o.orderId, 1);
  });

  it("sends again while it is open: more on the same number, until it is paid or made", async () => {
    const o = await order();
    const more = await order(o.guest, undefined, 2);
    expect(more).toMatchObject({ orderId: o.orderId, driveNumber: o.driveNumber, round: 2, created: false });
    await acceptRound(cashier, o.orderId, 1);
    await acceptRound(cashier, o.orderId, 2);
    await payAll(o.orderId);
    expect((await getDriveView(t1, o.guest)).mayAdd).toBe(false);
    expect(await fails(order(o.guest))).toBe("drive_order_locked");
    await setStatus(cashier, o.orderId, "ready");
    expect(await fails(order(o.guest))).toBe("drive_order_locked");
    await setStatus(cashier, o.orderId, "closed");
    const next = await order(o.guest);
    expect(next.created).toBe(true);
    expect(next.driveNumber).toBeGreaterThan(o.driveNumber);
    await rejectRound(cashier, next.orderId, 1);
  });

  it("two taps at once make one order", async () => {
    const guest = randomUUID();
    const [a, b] = await Promise.all([order(guest), order(guest)]);
    expect(a.orderId).toBe(b.orderId);
    expect(await db.$count(driveGuests, eq(driveGuests.guestKey, guest))).toBe(1);
    await setStatus(cashier, a.orderId, "cancelled");
  });

  it("a forgotten order of another day doesn't block the phone", async () => {
    const o = await accepted();
    await db.update(orders).set({ createdAt: new Date(Date.now() - 20 * 3600_000) }).where(eq(orders.id, o.orderId));
    expect((await getDriveView(t1, o.guest)).order).toBeNull();
    const next = await order(o.guest);
    expect(next.created).toBe(true);
    for (const id of [o.orderId, next.orderId]) await setStatus(cashier, id, "cancelled");
  });
});

describe("from the till to the window", () => {
  it("accept, make, pay, hand over; paying doesn't take it off the lane", async () => {
    const events: StampedEvent[] = [];
    const stop = subscribe((e) => events.push(e));
    const o = await order(undefined, undefined, 2, "سودا");
    expect((await barBoard(barista)).orders.some((x) => x.id === o.orderId)).toBe(false);
    await acceptRound(cashier, o.orderId, 1);
    const card = (await barBoard(barista)).orders.find((x) => x.id === o.orderId)!;
    expect(card).toMatchObject({ drive: o.driveNumber, car: "سودا", table: null });
    expect((await driveBoard(await branch(b1))).preparing).toContain(o.driveNumber);

    await payAll(o.orderId);
    expect(await getOrder(o.orderId)).toMatchObject({ status: "accepted", paymentStatus: "paid" });
    expect((await barBoard(barista)).orders.some((x) => x.id === o.orderId)).toBe(true);

    await markPrepared(barista, o.orderId, card.items.map((i) => i.id), true);
    expect((await getOrder(o.orderId)).status).toBe("ready");
    expect(await driveBoard(await branch(b1))).toMatchObject({ ready: expect.arrayContaining([o.driveNumber]) });
    expect((await getDriveView(t1, o.guest)).order?.status).toBe("ready");

    await setStatus(cashier, o.orderId, "closed");
    expect((await getDriveView(t1, o.guest)).order).toBeNull();
    const board = await driveBoard(await branch(b1));
    expect([...board.ready, ...board.preparing]).not.toContain(o.driveNumber);
    stop();
    const mine = events.filter((e) => "orderId" in e && e.orderId === o.orderId);
    expect(mine.length).toBeGreaterThan(4);
    expect(mine.every((e) => "driveNumber" in e && e.driveNumber === o.driveNumber && e.branchId === b1)).toBe(true);
    expect(JSON.stringify(events)).not.toContain(o.guest);
  });

  it("isn't handed over unpaid; handing it over clears it from the barista too", async () => {
    const o = await accepted();
    expect(await fails(setStatus(cashier, o.orderId, "closed"))).toBe("order_not_paid");
    await payAll(o.orderId);
    await setStatus(cashier, o.orderId, "closed");
    expect((await barBoard(barista)).orders.some((x) => x.id === o.orderId)).toBe(false);
  });

  it("not paid before it is accepted; a car that never came is cancelled; a paid one needs a refund first", async () => {
    const o = await order();
    expect(await fails(payAll(o.orderId))).toBe("order_pending");
    await acceptRound(cashier, o.orderId, 1);
    await payAll(o.orderId);
    expect(await fails(setStatus(cashier, o.orderId, "cancelled"))).toBe("refund_first");
    await refund(cashier, o.orderId, { amount: (await getOrder(o.orderId)).total });
    await setStatus(cashier, o.orderId, "cancelled");
    expect((await getDriveView(t1, o.guest)).order).toBeNull();
    const gone = await accepted();
    await setStatus(cashier, gone.orderId, "cancelled");
    expect((await barBoard(barista)).orders.some((x) => x.id === gone.orderId)).toBe(false);
  });

  it("rejecting it cancels it", async () => {
    const o = await order();
    await rejectRound(cashier, o.orderId, 1, "x");
    expect((await getOrder(o.orderId)).status).toBe("cancelled");
    expect((await getDriveView(t1, o.guest)).order).toBeNull();
  });

  it("the cashier takes one at the window: next number, straight to the barista", async () => {
    const a = await order();
    const o = await createPosOrder(cashier, { type: "drive_thru", items: line() });
    expect(o).toMatchObject({ driveNumber: a.driveNumber + 1, status: "accepted", tableId: null });
    await payAll(o.id);
    expect((await getOrder(o.id)).status).toBe("accepted");
    await setStatus(cashier, o.id, "ready");
    await setStatus(cashier, o.id, "closed");
    const [table] = await createTables({ branchId: b1, labels: [`DX${run}`] });
    expect(await fails(createPosOrder(cashier, { type: "drive_thru", tableId: table.id, items: line() }))).toBe("invalid_input");
    await rejectRound(cashier, a.orderId, 1);
  });

  it("counts in the report as drive-thru", async () => {
    const before = (await salesReport({ branchId: b1 })).drive;
    const o = await accepted();
    await payAll(o.orderId);
    const after = (await salesReport({ branchId: b1 })).drive;
    expect(after.orders).toBe(before.orders + 1);
    expect(after.sales - before.sales).toBe((await getOrder(o.orderId)).total);
    await setStatus(cashier, o.orderId, "closed");
  });
});

describe("the car", () => {
  it("a new order needs the car; more on the same order doesn't", async () => {
    expect(await fails(order(undefined, t1, 1, null))).toBe("car_required");
    expect(await fails(order(undefined, t1, 1, "   "))).toBe("car_required");
    const o = await order(undefined, t1, 1, "أسود كيا");
    expect((await order(o.guest, t1, 1, null)).created).toBe(false);
    expect((await getOrder(o.orderId)).carInfo).toBe("أسود كيا");
    await rejectRound(cashier, o.orderId, 1);
    await rejectRound(cashier, o.orderId, 2);
  });
});

describe("branches and roles", () => {
  it("another branch's cashier can't touch it", async () => {
    const o = await order();
    for (const p of [() => acceptRound(cashier2, o.orderId, 1), () => rejectRound(cashier2, o.orderId, 1), () => setStatus(cashier2, o.orderId, "cancelled"), () => payAll(o.orderId, cashier2)]) expect(await fails(p())).toBe("wrong_branch");
    expect((await listOrders({ branchId: b2 })).some((x) => x.id === o.orderId)).toBe(false);
    await rejectRound(cashier, o.orderId, 1);
  });

  it("closed: no new orders, the ones already in carry on; live for the guests", async () => {
    const o = await accepted();
    const events: StampedEvent[] = [];
    const stop = subscribe((e) => events.push(e));
    await setDriveOpen(cashier, false);
    stop();
    expect(events).toContainEqual(expect.objectContaining({ type: "drive.updated", branchId: b1, open: false }));
    expect(await fails(order())).toBe("drive_closed");
    expect((await getDriveView(t1, null)).open).toBe(false);
    expect((await getDriveView(t1, o.guest)).order?.id).toBe(o.orderId);
    expect((await order(undefined, t2)).created).toBe(true); // the other branch is still open
    await payAll(o.orderId);
    await setStatus(cashier, o.orderId, "closed");
    await setDriveOpen(cashier, true);
    expect(await fails(setDriveOpen(waiter, false))).toBe("role_not_allowed");
    expect(await fails(setDriveOpen(barista, false))).toBe("role_not_allowed");
    expect((await branch(b1)).driveOpen).toBe(true);
  });

  it("can't be switched off while orders are open", async () => {
    const o = await order();
    expect(await fails(updateDrive(b1, { active: false }))).toBe("drive_in_use");
    await rejectRound(cashier, o.orderId, 1);
  });
});

describe("the drive-thru window and the counter are kept apart", () => {
  it("each till works its own orders only, and a waiter none of the cars", async () => {
    const counter = await person("cashier", b1);
    await openShift(counter, { openingCash: 0 });
    expect(await fails(openShift(await person("cashier", b1), { openingCash: 0, kind: "drive" }))).toBe("drive_till_open");
    const fresh = await order();
    expect(await fails(acceptRound(counter, fresh.orderId, 1))).toBe("drive_till_only");
    expect(await fails(rejectRound(counter, fresh.orderId, 1))).toBe("drive_till_only");
    expect(await fails(acceptRound(waiter, fresh.orderId, 1))).toBe("role_not_allowed");
    const o = await accepted();
    expect(await fails(payAll(o.orderId, counter))).toBe("drive_till_only");
    expect(await fails(setStatus(counter, o.orderId, "ready"))).toBe("drive_till_only");
    expect(await fails(createPosOrder(counter, { type: "drive_thru", items: line() }))).toBe("drive_till_only");
    expect(await fails(setDriveOpen(counter, false))).toBe("drive_till_only");
    expect(await fails(createPosOrder(cashier, { type: "takeaway", items: line() }))).toBe("counter_till_only");
    const shop = await createPosOrder(counter, { type: "takeaway", items: line() });
    expect(await fails(payAll(shop.id, cashier))).toBe("counter_till_only");
    await payAll(shop.id, counter);

    await payAll(o.orderId);
    const day = businessDate();
    const rows = (await salesBreakdown({ branchId: b1, from: day, to: day })).byCashier;
    expect(rows.find((c) => c.staffId === cashier.staffId)).toMatchObject({ drive: true });
    expect(rows.find((c) => c.staffId === counter.staffId)).toMatchObject({ drive: false });
    await rejectRound(cashier, fresh.orderId, 1);
  });

  it("the window can't close with cars left; closed, the drive-thru takes no orders", async () => {
    const shift = (await getOpenShift(cashier.staffId))!;
    expect(await fails(closeShift(cashier, { shiftId: shift.id, countedCash: 0 }))).toBe("drive_lane_not_empty");
    for (const o of (await listOrders({ branchId: b1 })).filter((x) => x.type === "drive_thru" && ["pending", "accepted", "ready", "served"].includes(x.status))) {
      if (o.paymentStatus === "paid") {
        for (const r of new Set(o.items.filter((i) => i.status === "pending").map((i) => i.addedRound))) await rejectRound(cashier, o.id, r);
        await setStatus(cashier, o.id, "closed");
      } else if (o.paidTotal - o.refundedTotal > 0) {
        await refund(cashier, o.id, { amount: o.paidTotal - o.refundedTotal });
        await setStatus(cashier, o.id, "cancelled");
      } else await setStatus(cashier, o.id, "cancelled");
    }
    const events: StampedEvent[] = [];
    const stop = subscribe((e) => void events.push(e));
    const z = await closeShift(cashier, { shiftId: shift.id, countedCash: (await getOpenShift(cashier.staffId))!.openingCash });
    stop();
    expect(z.shift.kind).toBe("drive");
    expect(events).toContainEqual(expect.objectContaining({ type: "drive.updated", branchId: b1, open: false }));
    expect(await getDriveTill(b1)).toBeNull();
    expect(await fails(order())).toBe("drive_closed");
    expect((await getDriveView(t1, null)).open).toBe(false);
    expect((await driveBoard(await branch(b1))).open).toBe(false);

    const next = await person("cashier", b1);
    await openShift(next, { openingCash: 0, kind: "drive" });
    expect((await getDriveView(t1, null)).open).toBe(true);
    const o = await order();
    expect(o.created).toBe(true);
    await rejectRound(next, o.orderId, 1);
  });
});
