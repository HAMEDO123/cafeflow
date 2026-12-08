import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branches, feedback, orderItems, orders, staff, tables, type Feedback, type FeedbackStaff } from "@/db/schema";
import { areaOf, FEEDBACK_AREAS, FEEDBACK_PRAISE, ISSUE_KEYS, isLow, type FeedbackArea } from "@/lib/feedback";
import { assertBranch, assertRole, type Actor } from "./actor";
import { emit } from "./bus";
import { AppError, conflict, notFound } from "./errors";
import { BUSINESS_DAY_START_HOUR, TIME_ZONE } from "./time";

// --- the guest's link ----------------------------------------------------------

function secret(): string {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 16) throw new Error("SESSION_SECRET is missing or too short");
  return value;
}
const sign = (orderId: string) => createHmac("sha256", secret()).update(`feedback:${orderId}`).digest("base64url").slice(0, 16);

/** The code that lets whoever got this order rate it (on the tracking page, or later from a link). */
export const feedbackCode = (orderId: string) => `${orderId}.${sign(orderId)}`;

function orderOf(code: string): string {
  const [id, sig] = code.split(".");
  if (!id || !sig || !/^[0-9a-f-]{36}$/.test(id)) throw notFound("feedback");
  const a = Buffer.from(sig), b = Buffer.from(sign(id));
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw notFound("feedback");
  return id;
}

// --- rating -------------------------------------------------------------------

export const feedbackSchema = z.object({
  rating: z.number().int().min(1).max(5),
  issues: z.array(z.enum(ISSUE_KEYS as [string, ...string[]])).max(ISSUE_KEYS.length).default([]),
  praise: z.array(z.enum(FEEDBACK_PRAISE)).max(FEEDBACK_PRAISE.length).default([]),
  comment: z.string().trim().max(500).nullable().optional(),
  phone: z
    .string()
    .trim()
    .regex(/^[+0-9 ]{7,20}$/)
    .nullable()
    .optional()
    .or(z.literal("")),
  callback: z.boolean().default(false),
});
export type FeedbackInput = z.infer<typeof feedbackSchema>;

export type FeedbackContext = {
  branch: { nameAr: string; nameEn: string };
  order: { number: number; place: Place; items: { nameAr: string; nameEn: string; qty: number }[] };
  /** Already rated: the stars they gave. */
  rated: number | null;
  /** Too early (nothing made yet) or cancelled. */
  mayRate: boolean;
};
export type Place = { kind: "table"; label: string } | { kind: "drive"; n: number } | { kind: "takeaway" };

const placeOf = (o: { type: string; driveNumber: number | null }, tableLabel: string | null): Place =>
  o.type === "drive_thru" && o.driveNumber !== null ? { kind: "drive", n: o.driveNumber } : tableLabel ? { kind: "table", label: tableLabel } : { kind: "takeaway" };

/** Public: what the rating page shows for this code. */
export async function feedbackContext(code: string): Promise<FeedbackContext> {
  const orderId = orderOf(code);
  const [row] = await db
    .select({ order: orders, branch: branches, table: tables.label, rated: feedback.rating })
    .from(orders)
    .innerJoin(branches, eq(branches.id, orders.branchId))
    .leftJoin(tables, eq(tables.id, orders.tableId))
    .leftJoin(feedback, eq(feedback.orderId, orders.id))
    .where(eq(orders.id, orderId));
  if (!row) throw notFound("feedback");
  const items = await db
    .select({ nameAr: orderItems.nameAr, nameEn: orderItems.nameEn, qty: orderItems.qty })
    .from(orderItems)
    .where(and(eq(orderItems.orderId, orderId), sql`${orderItems.status} <> 'void'`));
  return {
    branch: { nameAr: row.branch.nameAr, nameEn: row.branch.nameEn },
    order: { number: row.order.number, place: placeOf(row.order, row.table), items },
    rated: row.rated,
    mayRate: rateable(row.order.status),
  };
}

const rateable = (status: string) => status !== "pending" && status !== "cancelled";

// A light guard against someone hammering the endpoint (one rating per order is the real rule).
const hits = new Map<string, number[]>();
export function assertFeedbackRate(ip: string | null) {
  if (!ip) return;
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((at) => now - at < 3600_000);
  if (recent.length >= 30) throw new AppError("too_many_requests", 429, "Too many ratings, try again later");
  hits.set(ip, [...recent, now]);
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v[v.length - 1] > 3600_000) hits.delete(k);
}

const minutes = (from: Date | null, to: Date | null) => (from && to ? Math.max(0, Math.round((+to - +from) / 60_000)) : null);

/** Public: the guest rates the order once. Keeps how long it took and who made it. Emits feedback.created. */
export async function submitFeedback(code: string, input: FeedbackInput): Promise<{ id: number }> {
  const orderId = orderOf(code);
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw notFound("feedback");
  if (!rateable(order.status)) throw conflict("feedback_too_early", "The order isn't ready to be rated");

  const items = await db.select().from(orderItems).where(and(eq(orderItems.orderId, orderId), inArray(orderItems.status, ["accepted"])));
  const accepted = items.filter((i) => i.acceptedAt).map((i) => +i.acceptedAt!);
  const allMade = items.length > 0 && items.every((i) => i.preparedAt);
  const readyAt = allMade ? new Date(Math.max(...items.map((i) => +i.preparedAt!))) : null;
  const acceptedAt = accepted.length ? new Date(Math.min(...accepted)) : null;

  const uniq = (list: (number | null)[]) => [...new Set(list.filter((x): x is number => x !== null))];
  // Made by: whoever marked the items made. Served by: whoever served it or handed it over,
  // else whoever accepted it (the waiter for a QR round), else whoever rang it up.
  const madeIds = uniq(items.map((i) => i.preparedBy));
  const acceptedIds = uniq(items.map((i) => i.acceptedBy));
  const servedIds = order.servedBy !== null ? [order.servedBy] : acceptedIds.length ? acceptedIds : uniq([order.createdBy]);
  const ids = uniq([...madeIds, ...servedIds]);
  const names = ids.length ? new Map((await db.select({ id: staff.id, name: staff.name }).from(staff).where(inArray(staff.id, ids))).map((s) => [s.id, s.name])) : new Map<number, string>();
  const crew: FeedbackStaff = [
    ...madeIds.map((id) => ({ role: "made" as const, name: names.get(id) ?? "" })),
    ...servedIds.map((id) => ({ role: "served" as const, name: names.get(id) ?? "" })),
  ].filter((s) => s.name);

  const low = isLow(input.rating);
  const phone = input.phone ? input.phone.replace(/\s+/g, "") : null;
  const [row] = await db
    .insert(feedback)
    .values({
      orderId,
      branchId: order.branchId,
      rating: input.rating,
      issues: low ? [...new Set(input.issues)] : [],
      praise: low ? [] : [...new Set(input.praise)],
      comment: input.comment?.trim() || null,
      phone,
      callback: !!phone && input.callback,
      waitMinutes: minutes(order.createdAt, readyAt),
      prepMinutes: minutes(acceptedAt, readyAt),
      staff: crew,
    })
    .onConflictDoNothing()
    .returning({ id: feedback.id });
  if (!row) throw conflict("already_rated", "This order was already rated");
  const areas = [...new Set(input.issues.map(areaOf).filter((a): a is FeedbackArea => a !== null))];
  emit({ type: "feedback.created", branchId: order.branchId, feedbackId: row.id, rating: input.rating, areas, number: order.number });
  return row;
}

// --- the panels -----------------------------------------------------------------

export type FeedbackFilter = "all" | "low" | "open";

export type FeedbackRow = Feedback & {
  branchAr: string;
  branchEn: string;
  number: number;
  place: Place;
  guestName: string | null;
  orderedAt: Date;
  total: number;
  items: { nameAr: string; nameEn: string; qty: number }[];
  resolvedByName: string | null;
};

export type FeedbackSummary = {
  count: number;
  average: number | null;
  /** How many gave 1..5 stars (index 0 = 1 star). */
  stars: number[];
  /** Ratings that named each area (low ratings only). */
  byArea: Record<FeedbackArea, number>;
  byIssue: Record<string, number>;
  byPraise: Record<string, number>;
  /** Average minutes from order to ready, over rated orders that have it. */
  averageWait: number | null;
  /** Low ratings nobody followed up yet; of those, guests waiting for a call. */
  open: number;
  callbacks: number;
  byBranch: { branchId: number; nameAr: string; nameEn: string; count: number; average: number; low: number }[];
};

const between = (from: string, to: string): SQL =>
  sql`${feedback.createdAt} >= ((${from}::date + make_interval(hours => ${BUSINESS_DAY_START_HOUR})) at time zone ${TIME_ZONE}) and ${feedback.createdAt} < ((${to}::date + 1 + make_interval(hours => ${BUSINESS_DAY_START_HOUR})) at time zone ${TIME_ZONE})`;

const scope = (branchId: number | null, from: string, to: string) => and(branchId === null ? undefined : eq(feedback.branchId, branchId), between(from, to));

export async function listFeedback(input: { branchId: number | null; from: string; to: string; filter?: FeedbackFilter; limit?: number }): Promise<FeedbackRow[]> {
  const where = and(
    scope(input.branchId, input.from, input.to),
    input.filter === "low" ? sql`${feedback.rating} <= 3` : undefined,
    input.filter === "open" ? and(sql`${feedback.rating} <= 3`, eq(feedback.status, "new")) : undefined,
  );
  const resolver = sql<string | null>`(select name from staff where staff.id = ${feedback.resolvedBy})`;
  const rows = await db
    .select({ f: feedback, branchAr: branches.nameAr, branchEn: branches.nameEn, order: orders, table: tables.label, resolvedByName: resolver })
    .from(feedback)
    .innerJoin(orders, eq(orders.id, feedback.orderId))
    .innerJoin(branches, eq(branches.id, feedback.branchId))
    .leftJoin(tables, eq(tables.id, orders.tableId))
    .where(where)
    .orderBy(desc(feedback.createdAt))
    .limit(input.limit ?? 200);
  const ids = rows.map((r) => r.order.id);
  const items = ids.length
    ? await db
        .select({ orderId: orderItems.orderId, nameAr: orderItems.nameAr, nameEn: orderItems.nameEn, qty: orderItems.qty })
        .from(orderItems)
        .where(and(inArray(orderItems.orderId, ids), sql`${orderItems.status} <> 'void'`))
    : [];
  return rows.map((r) => ({
    ...r.f,
    branchAr: r.branchAr,
    branchEn: r.branchEn,
    number: r.order.number,
    place: placeOf(r.order, r.table),
    guestName: r.order.guestName,
    orderedAt: r.order.createdAt,
    total: r.order.total,
    items: items.filter((i) => i.orderId === r.order.id).map(({ orderId: _o, ...i }) => (void _o, i)),
    resolvedByName: r.resolvedByName,
  }));
}

export async function feedbackSummary(input: { branchId: number | null; from: string; to: string }): Promise<FeedbackSummary> {
  const rows = await db
    .select({ branchId: feedback.branchId, rating: feedback.rating, issues: feedback.issues, praise: feedback.praise, wait: feedback.waitMinutes, status: feedback.status, callback: feedback.callback })
    .from(feedback)
    .where(scope(input.branchId, input.from, input.to));
  const stars = [0, 0, 0, 0, 0];
  const byArea = Object.fromEntries(FEEDBACK_AREAS.map((a) => [a, 0])) as Record<FeedbackArea, number>;
  const byIssue: Record<string, number> = {};
  const byPraise: Record<string, number> = {};
  const waits: number[] = [];
  let open = 0, callbacks = 0;
  const perBranch = new Map<number, { count: number; sum: number; low: number }>();
  for (const r of rows) {
    stars[r.rating - 1]++;
    for (const a of new Set(r.issues.map(areaOf))) if (a) byArea[a]++;
    for (const i of r.issues) byIssue[i] = (byIssue[i] ?? 0) + 1;
    for (const p of r.praise) byPraise[p] = (byPraise[p] ?? 0) + 1;
    if (r.wait !== null) waits.push(r.wait);
    const low = isLow(r.rating);
    if (low && r.status === "new") {
      open++;
      if (r.callback) callbacks++;
    }
    const b = perBranch.get(r.branchId) ?? { count: 0, sum: 0, low: 0 };
    b.count++;
    b.sum += r.rating;
    if (low) b.low++;
    perBranch.set(r.branchId, b);
  }
  const names = perBranch.size ? await db.select({ id: branches.id, nameAr: branches.nameAr, nameEn: branches.nameEn }).from(branches).where(inArray(branches.id, [...perBranch.keys()])) : [];
  const avg = (sum: number, n: number) => (n ? Math.round((sum / n) * 10) / 10 : null);
  return {
    count: rows.length,
    average: avg(rows.reduce((s, r) => s + r.rating, 0), rows.length),
    stars,
    byArea,
    byIssue,
    byPraise,
    averageWait: waits.length ? Math.round(waits.reduce((s, w) => s + w, 0) / waits.length) : null,
    open,
    callbacks,
    byBranch: names
      .map((b) => {
        const x = perBranch.get(b.id)!;
        return { branchId: b.id, nameAr: b.nameAr, nameEn: b.nameEn, count: x.count, average: avg(x.sum, x.count)!, low: x.low };
      })
      .sort((a, b) => a.average - b.average),
  };
}

export const resolveSchema = z.object({ note: z.string().trim().max(300).nullable().optional() });

/** Manager/owner: followed up (called the guest, talked to the team). */
export async function resolveFeedback(actor: Actor, id: number, note?: string | null): Promise<Feedback> {
  assertRole(actor, ["owner", "manager"]);
  const [row] = await db.select().from(feedback).where(eq(feedback.id, id));
  if (!row) throw notFound("feedback");
  assertBranch(actor, row.branchId);
  const [next] = await db
    .update(feedback)
    .set({ status: "resolved", resolvedBy: actor.staffId, resolvedAt: new Date(), resolution: note?.trim() || null })
    .where(eq(feedback.id, id))
    .returning();
  emit({ type: "feedback.updated", branchId: row.branchId, feedbackId: id });
  return next;
}
