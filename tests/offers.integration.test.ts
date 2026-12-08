/** Product offers end to end: the owner sets one, the menu shows it, orders are priced with it. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, getPool } from "@/db";
import { branches, orderItems, productOffers, products, staff } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { createOffer, deleteOffer, listOffers, setOfferActive, updateOffer } from "@/server/admin-offers";
import { createBranchOffer, deleteBranchOffer, listBranchOffers, setBranchAvailability, setBranchOfferActive } from "@/server/branch-menu";
import { productBranchOff } from "@/db/schema";
import { and } from "drizzle-orm";
import { getMenu } from "@/server/menu";
import { createPosOrder, getOrder, placeQrOrder } from "@/server/orders";
import { closeShift, getOpenShift, openShift } from "@/server/shifts";
import { createTables } from "@/server/admin-tables";
import { withOffer } from "@/lib/offers";

let b: number, other: number;
let cashier: Actor, manager: Actor, managerThere: Actor;
let P: { id: number; price: number };
let shiftId: number | null = null;
const code = async (p: Promise<unknown>) => ((await p.then(() => ({ code: "no error" }), (e) => e)) as { code?: string }).code;
const all = { branchIds: [], startsOn: null, endsOn: null, days: [], fromMinute: null, toMinute: null, active: true };

beforeAll(async () => {
  const stores = await db.select().from(branches);
  b = stores.find((x) => x.slug === "midtown")!.id;
  other = stores.find((x) => x.slug === "downtown")!.id;
  const people = await db.select().from(staff);
  cashier = { staffId: people.find((p) => p.role === "cashier" && p.active)!.id, role: "cashier", branchId: b };
  const mgr = people.find((p) => p.role === "manager" && p.active)!.id;
  manager = { staffId: mgr, role: "manager", branchId: b };
  managerThere = { staffId: mgr, role: "manager", branchId: other };
  const [p] = await db.select().from(products).where(eq(products.nameEn, "Cold Brew Bottle"));
  P = { id: p.id, price: p.price };
  await db.delete(productOffers).where(eq(productOffers.productId, P.id));
  if (!(await getOpenShift(cashier.staffId))) shiftId = (await openShift(cashier, { openingCash: 0 })).id;
});
afterAll(async () => {
  await db.delete(productOffers).where(eq(productOffers.productId, P.id));
  if (shiftId) await closeShift(cashier, { shiftId, countedCash: 0 });
  await getPool().end();
});

describe("an offer on a product", () => {
  it("rejects bad input", async () => {
    expect(await code(createOffer(P.id, { ...all, percent: 20, startsOn: "2026-12-10", endsOn: "2026-12-01" }))).toBe("offer_dates");
    expect(await code(createOffer(P.id, { ...all, percent: 20, fromMinute: 900, toMinute: null }))).toBe("offer_hours");
  });

  it("shows on this branch's menu, and guests and the cashier are charged the offer price", async () => {
    const offer = await createOffer(P.id, { ...all, percent: 25, branchIds: [b] });
    const mine = (await getMenu({ branchId: b })).categories.flatMap((c) => c.products).find((p) => p.id === P.id)!;
    expect(mine.offers?.map((o) => o.percent)).toEqual([25]);
    const theirs = (await getMenu({ branchId: other })).categories.flatMap((c) => c.products).find((p) => p.id === P.id);
    expect(theirs?.offers ?? []).toEqual([]);

    const [t] = await createTables({ branchId: b, labels: [`OF-${Math.random().toString(36).slice(2, 7)}`] });
    const qr = await placeQrOrder({ token: t.token, items: [{ productId: P.id, qty: 2, expectedUnitPrice: withOffer(P.price, 25) }] });
    const order = await getOrder(qr.orderId);
    expect(order.items[0]).toMatchObject({ unitPrice: withOffer(P.price, 25), offerPercent: 25, total: withOffer(P.price, 25) * 2 });
    expect(order.total).toBe(withOffer(P.price, 25) * 2);

    const pos = await createPosOrder(cashier, { type: "takeaway", items: [{ productId: P.id, qty: 1 }] });
    expect(pos.total).toBe(withOffer(P.price, 25));

    // switched off: back to the normal price
    await setOfferActive(offer.id, false);
    const plain = await createPosOrder(cashier, { type: "takeaway", items: [{ productId: P.id, qty: 1 }] });
    expect(plain.total).toBe(P.price);
    const [row] = await db.select({ offerPercent: orderItems.offerPercent }).from(orderItems).where(eq(orderItems.orderId, plain.id));
    expect(row.offerPercent).toBeNull();

    // an offer that ended yesterday doesn't apply
    await updateOffer(offer.id, { ...all, percent: 25, startsOn: "2020-01-01", endsOn: "2020-01-31" });
    expect((await createPosOrder(cashier, { type: "takeaway", items: [{ productId: P.id, qty: 1 }] })).total).toBe(P.price);

    await deleteOffer(offer.id);
    expect(await listOffers(P.id)).toEqual([]);
  });
});

describe("a branch manager's menu", () => {
  it("switches an item off and on at their branch only", async () => {
    await setBranchAvailability(manager, P.id, false);
    const off = await db.select().from(productBranchOff).where(eq(productBranchOff.productId, P.id));
    expect(off.map((r) => r.branchId)).toEqual([b]);
    expect(await code(createPosOrder(cashier, { type: "takeaway", items: [{ productId: P.id, qty: 1 }] }))).toBe("product_unavailable");
    await setBranchAvailability(manager, P.id, true);
    expect(await db.select().from(productBranchOff).where(and(eq(productBranchOff.productId, P.id), eq(productBranchOff.branchId, b)))).toHaveLength(0);
  });

  it("runs offers at their branch alone and can't touch the owner's or another branch's", async () => {
    const ownerOffer = await createOffer(P.id, { ...all, percent: 10 });
    const mine = await createBranchOffer(manager, P.id, { ...all, percent: 30, branchIds: [other] });
    expect(mine.branchIds).toEqual([b]); // whatever was sent, it runs at their branch
    const seen = await listBranchOffers(manager, P.id);
    expect(seen.map((o) => [o.percent, o.mine])).toEqual([[10, false], [30, true]]);
    expect(await listBranchOffers(managerThere, P.id)).toEqual([expect.objectContaining({ percent: 10, mine: false })]);
    expect(await code(setBranchOfferActive(manager, ownerOffer.id, false))).toBe("offer_not_yours");
    expect(await code(deleteBranchOffer(manager, ownerOffer.id))).toBe("offer_not_yours");
    expect(await code(deleteBranchOffer(managerThere, mine.id))).toBe("offer_not_yours");
    // the bigger one wins at their branch; the other branch keeps the owner's 10%
    expect((await createPosOrder(cashier, { type: "takeaway", items: [{ productId: P.id, qty: 1 }] })).total).toBe(withOffer(P.price, 30));
    await deleteBranchOffer(manager, mine.id);
    await deleteOffer(ownerOffer.id);
  });
});
