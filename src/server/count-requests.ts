import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branches, countRequests, storageLocations } from "@/db/schema";
import { assertRole, type Actor } from "./actor";
import { emit } from "./bus";
import { conflict, invalid, notFound } from "./errors";

/**
 * Count requests: the owner asks a branch to count one location or the whole site. The branch
 * manager sees it on the dashboard and staff see which locations are wanted in /stock. A request
 * is done once every requested location has a count submitted after it that was not rejected.
 */
export const countRequestSchema = z.object({
  branchId: z.number().int().positive(),
  locationId: z.number().int().positive().nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
});

export async function createCountRequest(actor: Actor, input: z.infer<typeof countRequestSchema>) {
  assertRole(actor, ["owner"]);
  const [site] = await db.select({ id: branches.id }).from(branches).where(eq(branches.id, input.branchId));
  if (!site) throw notFound("branch", { branchId: input.branchId });
  if (input.locationId) {
    const [loc] = await db.select({ branchId: storageLocations.branchId, active: storageLocations.active }).from(storageLocations).where(eq(storageLocations.id, input.locationId));
    if (!loc || loc.branchId !== input.branchId || !loc.active) throw invalid("invalid_location", "That location is not at this site");
  }
  const [row] = await db
    .insert(countRequests)
    .values({ branchId: input.branchId, locationId: input.locationId ?? null, note: input.note || null, requestedBy: actor.staffId })
    .returning();
  emit({ type: "stock.request", branchId: input.branchId });
  return row;
}

export async function cancelCountRequest(actor: Actor, id: number) {
  assertRole(actor, ["owner"]);
  const [row] = await db.update(countRequests).set({ cancelledAt: new Date() }).where(and(eq(countRequests.id, id), isNull(countRequests.cancelledAt))).returning();
  if (!row) throw conflict("request_not_open", "This request is already closed");
  return row;
}

export type CountRequestView = {
  id: number;
  branch: { id: number; nameAr: string; nameEn: string };
  /** null = the whole site */
  location: { id: number; nameAr: string; nameEn: string } | null;
  note: string | null;
  requestedBy: string | null;
  createdAt: string;
  cancelled: boolean;
  /** each location the request covers, with the count that answered it (if any) */
  locations: { id: number; nameAr: string; nameEn: string; countId: number | null; countStatus: "submitted" | "approved" | null }[];
  done: boolean;
  doneAt: string | null;
};

/**
 * Requests for one site (or every site when branchId is null): every open one, plus the closed
 * ones of the last `days` days.
 */
export async function listCountRequests(filter: { branchId: number | null; days?: number; openOnly?: boolean }): Promise<CountRequestView[]> {
  const days = filter.days ?? 30;
  const reqs = await db.execute<{ id: number; branch_id: number; b_ar: string; b_en: string; location_id: number | null; l_ar: string | null; l_en: string | null; note: string | null; requested_by: string | null; created_at: string; cancelled_at: string | null; done_at: string | null }>(sql`
    select r.id, r.branch_id, b.name_ar as b_ar, b.name_en as b_en, r.location_id, l.name_ar as l_ar, l.name_en as l_en,
      r.note, s.name as requested_by, r.created_at, r.cancelled_at, r.done_at
    from count_requests r
    join branches b on b.id = r.branch_id
    left join storage_locations l on l.id = r.location_id
    left join staff s on s.id = r.requested_by
    where (${filter.branchId}::int is null or r.branch_id = ${filter.branchId}::int)
      and (r.created_at > now() - make_interval(days => ${days}) or (r.cancelled_at is null and r.done_at is null))
    order by r.created_at desc
    limit 100`);
  if (!reqs.rows.length) return [];
  const branchIds = [...new Set(reqs.rows.map((r) => r.branch_id))];
  const locs = await db.execute<{ id: number; branch_id: number; name_ar: string; name_en: string }>(sql`
    select id, branch_id, name_ar, name_en from storage_locations
    where active and branch_id in (${sql.join(branchIds.map((id) => sql`${id}`), sql`, `)})
      -- a shelf with nothing to count can't be submitted, so a request can't wait for it
      and (exists (select 1 from stock_batches b where b.location_id = storage_locations.id) or exists (select 1 from stock_item_sites x where x.default_location_id = storage_locations.id))
    order by sort, id`);
  const since = reqs.rows.reduce((min, r) => (r.created_at < min ? r.created_at : min), reqs.rows[0].created_at);
  const counts = await db.execute<{ id: number; branch_id: number; location_id: number; status: "submitted" | "approved"; submitted_at: string }>(sql`
    select id, branch_id, location_id, status, submitted_at from stock_counts
    where status <> 'rejected' and submitted_at >= ${since}::timestamptz
      and branch_id in (${sql.join(branchIds.map((id) => sql`${id}`), sql`, `)})
    order by submitted_at`);

  const finished: { id: number; at: Date }[] = [];
  const views = reqs.rows.map((r): CountRequestView => {
    const created = new Date(r.created_at).getTime();
    const wanted = r.location_id ? [{ id: r.location_id, name_ar: r.l_ar ?? "", name_en: r.l_en ?? "" }] : locs.rows.filter((l) => l.branch_id === r.branch_id);
    const locations = wanted.map((l) => {
      const c = counts.rows.find((x) => x.location_id === l.id && new Date(x.submitted_at).getTime() >= created);
      return { id: l.id, nameAr: l.name_ar, nameEn: l.name_en, countId: c?.id ?? null, countStatus: c?.status ?? null, at: c?.submitted_at ?? null };
    });
    const complete = locations.length > 0 && locations.every((l) => l.countId !== null);
    const done = r.done_at !== null || complete;
    const doneAt = r.done_at ?? (complete ? locations.map((l) => l.at!).reduce((a, b) => (new Date(a) > new Date(b) ? a : b)) : null);
    if (complete && r.done_at === null && r.cancelled_at === null) finished.push({ id: r.id, at: new Date(doneAt!) });
    return {
      id: r.id,
      branch: { id: r.branch_id, nameAr: r.b_ar, nameEn: r.b_en },
      location: r.location_id ? { id: r.location_id, nameAr: r.l_ar ?? "", nameEn: r.l_en ?? "" } : null,
      note: r.note,
      requestedBy: r.requested_by,
      createdAt: new Date(r.created_at).toISOString(),
      cancelled: r.cancelled_at !== null,
      locations: locations.map((l) => ({ id: l.id, nameAr: l.nameAr, nameEn: l.nameEn, countId: l.countId, countStatus: l.countStatus })),
      done,
      doneAt: doneAt ? new Date(doneAt).toISOString() : null,
    };
  });
  for (const f of finished) await db.update(countRequests).set({ doneAt: f.at }).where(and(eq(countRequests.id, f.id), isNull(countRequests.doneAt)));
  return filter.openOnly ? views.filter((v) => !v.done && !v.cancelled) : views;
}
