import "server-only";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { productOffers, products } from "@/db/schema";
import type { OfferRule } from "@/lib/offers";
import { invalid, notFound } from "./errors";
import { invalidateMenu } from "./menu";

/** Owner: percent-off offers on one product (src/lib/offers.ts). Every change refreshes open menus and POS screens. */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const offerInputSchema = z.object({
  percent: z.number().int().min(1).max(90),
  branchIds: z.array(z.number().int().positive()).max(50).default([]),
  startsOn: day.nullable().default(null),
  endsOn: day.nullable().default(null),
  days: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  fromMinute: z.number().int().min(0).max(1439).nullable().default(null),
  toMinute: z.number().int().min(0).max(1440).nullable().default(null),
  active: z.boolean().default(true),
});
export type OfferInput = z.infer<typeof offerInputSchema>;
export const offerPatchSchema = z.object({ active: z.boolean() });

const toRule = (r: typeof productOffers.$inferSelect): OfferRule => ({
  id: r.id,
  productId: r.productId,
  percent: r.percent,
  branchIds: r.branchIds,
  startsOn: r.startsOn,
  endsOn: r.endsOn,
  days: r.days,
  fromMinute: r.fromMinute,
  toMinute: r.toMinute,
  active: r.active,
});

function check(input: OfferInput) {
  if (input.startsOn && input.endsOn && input.endsOn < input.startsOn) throw invalid("offer_dates", "The end date is before the start date");
  if ((input.fromMinute === null) !== (input.toMinute === null)) throw invalid("offer_hours", "Give both hours, or neither");
  if (input.fromMinute !== null && input.fromMinute === input.toMinute) throw invalid("offer_hours", "The hours can't be the same");
  return { ...input, days: [...new Set(input.days)].sort(), branchIds: [...new Set(input.branchIds)] };
}

export async function listOffers(productId: number): Promise<OfferRule[]> {
  const rows = await db.select().from(productOffers).where(eq(productOffers.productId, productId)).orderBy(asc(productOffers.id));
  return rows.map(toRule);
}

export async function createOffer(productId: number, input: OfferInput): Promise<OfferRule> {
  const [p] = await db.select({ id: products.id }).from(products).where(eq(products.id, productId));
  if (!p) throw notFound("product");
  const [row] = await db.insert(productOffers).values({ productId, ...check(input) }).returning();
  invalidateMenu();
  return toRule(row!);
}

export async function updateOffer(id: number, input: OfferInput): Promise<OfferRule> {
  const [row] = await db.update(productOffers).set(check(input)).where(eq(productOffers.id, id)).returning();
  if (!row) throw notFound("offer");
  invalidateMenu();
  return toRule(row);
}

export async function setOfferActive(id: number, active: boolean): Promise<OfferRule> {
  const [row] = await db.update(productOffers).set({ active }).where(eq(productOffers.id, id)).returning();
  if (!row) throw notFound("offer");
  invalidateMenu();
  return toRule(row);
}

export async function deleteOffer(id: number): Promise<void> {
  const [row] = await db.delete(productOffers).where(eq(productOffers.id, id)).returning({ id: productOffers.id });
  if (!row) throw notFound("offer");
  invalidateMenu();
}
