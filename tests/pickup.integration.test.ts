/**
 * Order ahead (pickup): a link per branch, switched on by the owner; a phone orders only while a
 * counter till is open; the cashier accepts, the guest follows their own order and pays at the counter.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, getPool } from "@/db";
import { branches, products, staff } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { updatePickup } from "@/server/drive";
import { acceptRound, getOrder, getPickupView, isDriveGuest, pay, placePickupOrder } from "@/server/orders";
import { closeShift, openShift } from "@/server/shifts";

const run = Date.now().toString(36);
const code = async (p: Promise<unknown>) => ((await p.then(() => ({ code: "no error" }), (e) => e)) as { code?: string }).code;
let branchId: number;
let cashier: Actor;
let token: string;
let P: { id: number; price: number };
let shiftId: number | null = null;
const line = (qty = 1) => [{ productId: P.id, qty }];

beforeAll(async () => {
  const [b] = await db.insert(branches).values({ slug: `pk${run}`, nameAr: `فرع ${run}`, nameEn: `Branch ${run}`, kind: "store", active: true }).returning();
  branchId = b.id;
  const [s] = await db.insert(staff).values({ name: `cashier pk${run}`, role: "cashier", branchId }).returning();
  cashier = { staffId: s.id, role: "cashier", branchId };
  const [p] = await db.select().from(products).where(eq(products.nameEn, "Cold Brew Bottle"));
  P = { id: p.id, price: p.price };
});

afterAll(async () => {
  if (shiftId) await closeShift(cashier, { shiftId, countedCash: 0 }).catch(() => undefined);
  await getPool().end();
});

describe("ordering ahead", () => {
  it("is off until the owner switches it on; switching on gives the branch a link", async () => {
    const before = (await db.select().from(branches).where(eq(branches.id, branchId)))[0];
    expect(before.pickupActive).toBe(false);
    const on = await updatePickup(branchId, { active: true });
    expect(on.pickupActive).toBe(true);
    expect(on.pickupToken).toMatch(/.{8,}/);
    token = on.pickupToken!;
  });

  it("takes orders only while a counter till is open at the branch", async () => {
    expect((await getPickupView(token, null)).open).toBe(false);
    expect(await code(placePickupOrder({ token, guest: randomUUID(), items: line(), guestName: "سارة" }))).toBe("pickup_closed");
    shiftId = (await openShift(cashier, { openingCash: 0 })).id;
    expect((await getPickupView(token, null)).open).toBe(true);
  });

  it("needs a name, makes a pending pickup order the phone follows, and adds rounds to it", async () => {
    const guest = randomUUID();
    expect(await code(placePickupOrder({ token, guest, items: line(), guestName: "  " }))).toBe("name_required");
    const first = await placePickupOrder({ token, guest, items: line(), guestName: "سارة" });
    expect(first).toMatchObject({ round: 1, created: true });
    const o = await getOrder(first.orderId);
    expect(o).toMatchObject({ type: "pickup", source: "qr", status: "pending", guestName: "سارة", tableId: null, branchId });
    expect(await isDriveGuest(first.orderId, guest)).toBe(true);
    expect(await isDriveGuest(first.orderId, randomUUID())).toBe(false);
    const view = await getPickupView(token, guest);
    expect(view.order?.id).toBe(first.orderId);
    expect((await getPickupView(token, randomUUID())).order).toBeNull();
    const more = await placePickupOrder({ token, guest, items: line(), guestName: "سارة" });
    expect(more).toMatchObject({ orderId: first.orderId, round: 2, created: false });
  });

  it("the counter accepts it and takes payment on collection; then the phone is free again", async () => {
    const guest = randomUUID();
    const placed = await placePickupOrder({ token, guest, items: line(2), guestName: "علي" });
    await acceptRound(cashier, placed.orderId, 1);
    expect((await getOrder(placed.orderId)).status).toBe("accepted");
    const { total } = await getOrder(placed.orderId);
    expect(total).toBe(P.price * 2);
    await pay(cashier, placed.orderId, { method: "cash", amount: total, tendered: total, close: true });
    expect((await getOrder(placed.orderId)).status).toBe("closed");
    expect((await getPickupView(token, guest)).order).toBeNull();
    // a paid order takes no more rounds: the next one is a new order
    const next = await placePickupOrder({ token, guest, items: line(), guestName: "علي" });
    expect(next.created).toBe(true);
  });

  it("can't be switched off while orders are open; a new link stops the old one", async () => {
    expect(await code(updatePickup(branchId, { active: false }))).toBe("pickup_in_use");
    const fresh = await updatePickup(branchId, { regenerateToken: true });
    expect(fresh.pickupToken).not.toBe(token);
    expect(await code(placePickupOrder({ token, guest: randomUUID(), items: line(), guestName: "x y" }))).toBe("pickup_not_found");
  });
});
