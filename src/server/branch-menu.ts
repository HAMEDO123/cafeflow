import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { productBranchOff, productOffers, products } from "@/db/schema";
import type { OfferRule } from "@/lib/offers";
import type { Actor } from "./actor";
import { createOffer, deleteOffer, setOfferActive, updateOffer, type OfferInput } from "./admin-offers";
import { AppError, invalid, notFound } from "./errors";
import { invalidateMenu } from "./menu";

/**
 * A branch manager's part of the menu: their own branch only. They switch items on or off there, and
 * run offers that apply at their branch alone. Names, prices, photos and every-branch offers stay with
 * the owner (shown to them, not changeable).
 */

function branchOf(actor: Actor): number {
  if (actor.branchId === null) throw invalid("branch_required", "Sign in to a branch");
  return actor.branchId;
}

/** An offer the manager may change: one that runs at their branch and nowhere else. */
export const isBranchOffer = (o: Pick<OfferRule, "branchIds">, branchId: number) => o.branchIds.length === 1 && o.branchIds[0] === branchId;

async function ownOffer(actor: Actor, id: number) {
  const branchId = branchOf(actor);
  const [o] = await db.select().from(productOffers).where(eq(productOffers.id, id));
  if (!o) throw notFound("offer");
  if (!isBranchOffer(o, branchId)) throw new AppError("offer_not_yours", 403, "This offer is set by the owner");
  return o;
}

async function productExists(productId: number) {
  const [p] = await db.select({ id: products.id }).from(products).where(eq(products.id, productId));
  if (!p) throw notFound("product");
}

/** Switch an item on or off at the manager's branch. */
export async function setBranchAvailability(actor: Actor, productId: number, available: boolean): Promise<void> {
  const branchId = branchOf(actor);
  await productExists(productId);
  if (available) await db.delete(productBranchOff).where(and(eq(productBranchOff.productId, productId), eq(productBranchOff.branchId, branchId)));
  else await db.insert(productBranchOff).values({ productId, branchId }).onConflictDoNothing();
  invalidateMenu(branchId);
}

/** Offers that apply at the manager's branch on one product, each marked whether it is theirs to change. */
export async function listBranchOffers(actor: Actor, productId: number): Promise<(OfferRule & { mine: boolean })[]> {
  const branchId = branchOf(actor);
  const rows = await db.select().from(productOffers).where(eq(productOffers.productId, productId)).orderBy(asc(productOffers.id));
  return rows
    .filter((r) => r.branchIds.length === 0 || r.branchIds.includes(branchId))
    .map((r) => ({ id: r.id, productId: r.productId, percent: r.percent, branchIds: r.branchIds, startsOn: r.startsOn, endsOn: r.endsOn, days: r.days, fromMinute: r.fromMinute, toMinute: r.toMinute, active: r.active, mine: isBranchOffer(r, branchId) }));
}

/** A new offer at the manager's branch (whatever branches were sent, it runs at theirs only). */
export async function createBranchOffer(actor: Actor, productId: number, input: OfferInput): Promise<OfferRule> {
  return createOffer(productId, { ...input, branchIds: [branchOf(actor)] });
}

export async function updateBranchOffer(actor: Actor, id: number, input: OfferInput): Promise<OfferRule> {
  await ownOffer(actor, id);
  return updateOffer(id, { ...input, branchIds: [branchOf(actor)] });
}

export async function setBranchOfferActive(actor: Actor, id: number, active: boolean): Promise<OfferRule> {
  await ownOffer(actor, id);
  return setOfferActive(id, active);
}

export async function deleteBranchOffer(actor: Actor, id: number): Promise<void> {
  await ownOffer(actor, id);
  await deleteOffer(id);
}
