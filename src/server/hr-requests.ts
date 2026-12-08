import "server-only";
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { hrEmployees, hrRequests, hrRoster, staff, type RosterBefore } from "@/db/schema";
import { addDaysTo } from "@/lib/attendance-math";
import type { Actor } from "./actor";
import { normalizeName } from "./auth";
import { emit } from "./bus";
import { conflict, forbidden, invalid, notFound } from "./errors";
import { assertEditable, dateStr, hrScope, MANAGER_EDIT_DAYS } from "./hr";
import { businessDate } from "./time";

/**
 * Leave and departure requests. People send them from their own portal; their branch's manager
 * decides. A manager's own request is the owner's to decide, and the owner may decide any.
 *
 * Approving a leave writes it on the roster (days off stay days off), approving a departure excuses
 * that part of the shift in the attendance. Both can be revoked, which puts the roster back.
 */
export const REQUEST_KINDS = ["annual", "sick", "unpaid", "departure"] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
export type RequestStatus = "pending" | "approved" | "rejected" | "cancelled";

/** Sick leave may be reported afterwards, this many days back. */
const SICK_BACK_DAYS = 7;
const MAX_LEAVE_DAYS = 60;
const MAX_AHEAD_DAYS = 365;
const MAX_DEPARTURE_MIN = 12 * 60;
const MAX_PENDING = 10;

const minutes = z.number().int().min(0).max(1439);
export const requestSchema = z.object({
  kind: z.enum(REQUEST_KINDS),
  fromDate: dateStr,
  toDate: dateStr,
  fromMin: minutes.nullable().optional(),
  toMin: minutes.nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
  requestId: z.string().max(60).optional(),
});

const departureLength = (from: number, to: number) => (to > from ? to - from : to + 1440 - from);
const overlap = (a: { date: string; fromMin: number; toMin: number }, b: { date: string; fromMin: number; toMin: number }) => {
  const abs = (x: typeof a) => {
    const from = Date.parse(`${x.date}T00:00:00Z`) / 60_000 + x.fromMin;
    return [from, from + departureLength(x.fromMin, x.toMin)];
  };
  const [a1, a2] = abs(a);
  const [b1, b2] = abs(b);
  return a1 < b2 && b1 < a2;
};

/** The employee a sign-in belongs to. The first request links them when the name matches exactly one. */
async function employeeOf(account: typeof staff.$inferSelect, branchId: number) {
  const [linked] = await db.select().from(hrEmployees).where(eq(hrEmployees.staffId, account.id));
  if (linked) return linked;
  const free = await db
    .select()
    .from(hrEmployees)
    .where(and(eq(hrEmployees.branchId, branchId), eq(hrEmployees.active, true), isNull(hrEmployees.staffId)));
  const same = free.filter((e) => normalizeName(e.name) === normalizeName(account.name));
  if (same.length !== 1) return null;
  const [row] = await db
    .update(hrEmployees)
    .set({ staffId: account.id })
    .where(and(eq(hrEmployees.id, same[0].id), isNull(hrEmployees.staffId)))
    .returning();
  return row ?? null;
}

export async function createRequest(actor: Actor, input: z.infer<typeof requestSchema>) {
  if (actor.role === "owner" || actor.branchId === null) throw forbidden("role_not_allowed");
  const today = businessDate();
  const departure = input.kind === "departure";
  const toDate = departure ? input.fromDate : input.toDate;
  const fromMin = departure ? (input.fromMin ?? null) : null;
  const toMin = departure ? (input.toMin ?? null) : null;
  if (toDate < input.fromDate || toDate > addDaysTo(today, MAX_AHEAD_DAYS) || toDate > addDaysTo(input.fromDate, MAX_LEAVE_DAYS - 1)) throw invalid("hr_request_range");
  if (departure && (fromMin === null || toMin === null || fromMin === toMin || departureLength(fromMin, toMin) > MAX_DEPARTURE_MIN)) throw invalid("hr_request_range");
  if (input.fromDate < (input.kind === "sick" ? addDaysTo(today, -SICK_BACK_DAYS) : today)) throw invalid("hr_request_past");

  const [account] = await db.select().from(staff).where(eq(staff.id, actor.staffId));
  if (!account) throw notFound("staff");
  const employee = await employeeOf(account, actor.branchId);
  // Their own branch's manager, also when they are covering another branch today.
  const branchId = employee?.active ? employee.branchId : actor.branchId;

  const row = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7311, ${actor.staffId})`);
    const mine = await tx
      .select()
      .from(hrRequests)
      .where(and(eq(hrRequests.staffId, actor.staffId), inArray(hrRequests.status, ["pending", "approved"]), gte(hrRequests.toDate, addDaysTo(input.fromDate, -1)), lte(hrRequests.fromDate, addDaysTo(toDate, 1))));
    const clash = mine.some((r) =>
      departure && r.kind === "departure"
        ? overlap({ date: r.fromDate, fromMin: r.fromMin!, toMin: r.toMin! }, { date: input.fromDate, fromMin: fromMin!, toMin: toMin! })
        : r.toDate >= input.fromDate && r.fromDate <= toDate,
    );
    if (clash) throw conflict("hr_request_overlap");
    const waiting = await tx.$count(hrRequests, and(eq(hrRequests.staffId, actor.staffId), eq(hrRequests.status, "pending")));
    if (waiting >= MAX_PENDING) throw conflict("hr_request_many");
    const [r] = await tx
      .insert(hrRequests)
      .values({ staffId: actor.staffId, branchId, kind: input.kind, fromDate: input.fromDate, toDate, fromMin, toMin, note: input.note || null })
      .returning({ id: hrRequests.id });
    return r;
  });
  emit({ type: "hr.request", branchId, staffId: actor.staffId, status: "pending" });
  return row;
}

export type MyRequest = { id: number; kind: RequestKind; fromDate: string; toDate: string; fromMin: number | null; toMin: number | null; note: string | null; status: RequestStatus; reviewNote: string | null; reviewedBy: string | null; unseen: boolean; createdAt: string };

export async function myRequests(actor: Actor): Promise<MyRequest[]> {
  const rows = await db
    .select({ r: hrRequests, by: staff.name })
    .from(hrRequests)
    .leftJoin(staff, eq(staff.id, hrRequests.reviewedBy))
    .where(eq(hrRequests.staffId, actor.staffId))
    .orderBy(desc(hrRequests.createdAt))
    .limit(30);
  return rows.map(({ r, by }) => ({
    id: r.id,
    kind: r.kind,
    fromDate: r.fromDate,
    toDate: r.toDate,
    fromMin: r.fromMin,
    toMin: r.toMin,
    note: r.note,
    status: r.status,
    reviewNote: r.reviewNote,
    reviewedBy: by,
    unseen: r.reviewedAt !== null && r.seenAt === null,
    createdAt: r.createdAt.toISOString(),
  }));
}

/** The person has seen the decisions shown to them. */
export async function markSeen(actor: Actor) {
  await db
    .update(hrRequests)
    .set({ seenAt: new Date() })
    .where(and(eq(hrRequests.staffId, actor.staffId), isNull(hrRequests.seenAt), sql`${hrRequests.reviewedAt} is not null`));
  return { ok: true };
}

/** Takes back one's own request while nobody has decided it. */
export async function cancelRequest(actor: Actor, requestId: number) {
  const [row] = await db
    .update(hrRequests)
    .set({ status: "cancelled" })
    .where(and(eq(hrRequests.id, requestId), eq(hrRequests.staffId, actor.staffId), eq(hrRequests.status, "pending")))
    .returning({ branchId: hrRequests.branchId });
  if (!row) throw conflict("hr_request_decided");
  emit({ type: "hr.request", branchId: row.branchId, staffId: actor.staffId, status: "cancelled" });
  return { ok: true };
}

// --- deciding ---------------------------------------------------------------------

export const decideSchema = z.object({
  approve: z.boolean(),
  note: z.string().trim().max(300).nullable().optional(),
  /** Who this is on the roster, when the sign-in isn't linked yet: an employee, or a new one. */
  employeeId: z.number().int().positive().optional(),
  createEmployee: z.boolean().optional(),
});
export const revokeSchema = z.object({ note: z.string().trim().min(2).max(300) });

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Locks a request and checks that this person may decide it. */
async function lockRequest(tx: Tx, actor: Actor, requestId: number) {
  const scope = hrScope(actor);
  const [row] = await tx.select().from(hrRequests).where(eq(hrRequests.id, requestId)).for("update");
  if (!row) throw notFound("hr_request");
  if (scope !== null && row.branchId !== scope) throw forbidden("wrong_branch");
  const [account] = await tx.select().from(staff).where(eq(staff.id, row.staffId));
  if (scope !== null && (account.role === "manager" || row.staffId === actor.staffId)) throw forbidden("hr_request_owner");
  return { row, account };
}

const JOB_OF = { manager: "manager", cashier: "cashier", waiter: "waiter", barista: "barista", stock: "stock", kitchen: "baker", owner: null } as const;

export async function decideRequest(actor: Actor, requestId: number, input: z.infer<typeof decideSchema>) {
  const note = input.note || null;
  if (!input.approve && (note?.length ?? 0) < 2) throw invalid("note_required");
  const done = await db.transaction(async (tx) => {
    const { row, account } = await lockRequest(tx, actor, requestId);
    if (row.status !== "pending") throw conflict("hr_request_decided");
    const review = { reviewedBy: actor.staffId, reviewedAt: new Date(), reviewNote: note, seenAt: null };
    if (!input.approve) {
      await tx.update(hrRequests).set({ ...review, status: "rejected" }).where(eq(hrRequests.id, row.id));
      return { row, status: "rejected" as const };
    }
    // Days a manager can no longer touch on the roster stay closed here too, with a week to answer.
    if (actor.role !== "owner" && row.fromDate < addDaysTo(businessDate(), -MANAGER_EDIT_DAYS - SICK_BACK_DAYS)) throw forbidden("hr_day_closed");

    let [employee] = await tx.select().from(hrEmployees).where(eq(hrEmployees.staffId, row.staffId));
    if (!employee && input.createEmployee) {
      [employee] = await tx.insert(hrEmployees).values({ name: account.name, branchId: row.branchId, jobTitle: JOB_OF[account.role], staffId: row.staffId }).returning();
    } else if (!employee && input.employeeId) {
      [employee] = await tx
        .update(hrEmployees)
        .set({ staffId: row.staffId })
        .where(and(eq(hrEmployees.id, input.employeeId), eq(hrEmployees.branchId, row.branchId), eq(hrEmployees.active, true), isNull(hrEmployees.staffId)))
        .returning();
      if (!employee) throw invalid("hr_pick_employee");
    }
    if (!employee) throw invalid("hr_pick_employee");

    const replaced: RosterBefore[] = [];
    if (row.kind !== "departure") {
      const days = await tx
        .select()
        .from(hrRoster)
        .where(and(eq(hrRoster.employeeId, employee.id), gte(hrRoster.date, row.fromDate), lte(hrRoster.date, row.toDate)))
        .for("update");
      for (let d = row.fromDate; d <= row.toDate; d = addDaysTo(d, 1)) {
        const was = days.find((x) => x.date === d);
        if (was?.kind === "off") continue; // a day off isn't a day of leave
        replaced.push({ date: d, before: was ? { kind: was.kind, shiftId: was.shiftId, startMin: was.startMin, endMin: was.endMin } : null });
        const values = { kind: row.kind, shiftId: null, startMin: null, endMin: null, setBy: actor.staffId, updatedAt: new Date() };
        await tx
          .insert(hrRoster)
          .values({ employeeId: employee.id, date: d, ...values })
          .onConflictDoUpdate({ target: [hrRoster.employeeId, hrRoster.date], set: values });
      }
    }
    await tx
      .update(hrRequests)
      .set({ ...review, status: "approved", employeeId: employee.id, replaced })
      .where(eq(hrRequests.id, row.id));
    return { row, status: "approved" as const };
  });
  emit({ type: "hr.request", branchId: done.row.branchId, staffId: done.row.staffId, status: done.status });
  if (done.status === "approved") emit({ type: "attendance.punch", branchId: done.row.branchId });
  return { status: done.status };
}

/** Takes back an approval: the roster days it replaced (and nobody changed since) go back to what they were. */
export async function revokeRequest(actor: Actor, requestId: number, note: string) {
  const row = await db.transaction(async (tx) => {
    const { row } = await lockRequest(tx, actor, requestId);
    if (row.status !== "approved") throw conflict("hr_request_decided");
    assertEditable(actor, row.fromDate);
    if (row.employeeId !== null && row.kind !== "departure") {
      for (const { date, before } of row.replaced ?? []) {
        const where = and(eq(hrRoster.employeeId, row.employeeId), eq(hrRoster.date, date), eq(hrRoster.kind, row.kind));
        if (before) await tx.update(hrRoster).set({ ...before, setBy: actor.staffId, updatedAt: new Date() }).where(where);
        else await tx.delete(hrRoster).where(where);
      }
    }
    await tx
      .update(hrRequests)
      .set({ status: "rejected", reviewedBy: actor.staffId, reviewedAt: new Date(), reviewNote: note, seenAt: null })
      .where(eq(hrRequests.id, row.id));
    return row;
  });
  emit({ type: "hr.request", branchId: row.branchId, staffId: row.staffId, status: "rejected" });
  emit({ type: "attendance.punch", branchId: row.branchId });
  return { ok: true };
}

// --- views ------------------------------------------------------------------------

/** How many requests wait for this person: a manager's branch, or the managers' own for the owner. */
export async function pendingRequests(actor: Actor): Promise<number> {
  const scope = hrScope(actor);
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(hrRequests)
    .innerJoin(staff, eq(staff.id, hrRequests.staffId))
    .where(and(eq(hrRequests.status, "pending"), scope === null ? eq(staff.role, "manager") : and(eq(hrRequests.branchId, scope), ne(staff.role, "manager"))));
  return r.n;
}

export type RequestView = {
  id: number;
  branchId: number;
  name: string;
  /** The requester's job in the portals. */
  role: (typeof staff.$inferSelect)["role"];
  employeeId: number | null;
  kind: RequestKind;
  fromDate: string;
  toDate: string;
  fromMin: number | null;
  toMin: number | null;
  note: string | null;
  status: RequestStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
  /** pending leave: scheduled shifts in it. pending departure: the shift of that day. */
  shifts: number;
  shift: { startMin: number; endMin: number } | null;
  /** pending: colleagues of the branch on leave at the same time. */
  away: string[];
};

/** Requests of a branch (owner: of every branch). The ones waiting, oldest first, then the decided ones. */
export async function listRequests(actor: Actor, branchId: number | null, decided = 80): Promise<RequestView[]> {
  const scope = hrScope(actor);
  const site = scope ?? branchId;
  const reviewer = sql<string | null>`(select s.name from staff s where s.id = ${hrRequests.reviewedBy})`;
  const base = and(site === null ? undefined : eq(hrRequests.branchId, site), scope === null ? undefined : ne(staff.role, "manager"));
  const select = () =>
    db
      .select({ r: hrRequests, name: staff.name, role: staff.role, linked: hrEmployees.id, linkedName: hrEmployees.name, reviewer })
      .from(hrRequests)
      .innerJoin(staff, eq(staff.id, hrRequests.staffId))
      .leftJoin(hrEmployees, eq(hrEmployees.staffId, hrRequests.staffId));
  const [waiting, past] = await Promise.all([
    select()
      .where(and(base, eq(hrRequests.status, "pending")))
      .orderBy(asc(hrRequests.createdAt))
      .limit(200),
    select()
      .where(and(base, inArray(hrRequests.status, ["approved", "rejected"])))
      .orderBy(desc(hrRequests.reviewedAt))
      .limit(decided),
  ]);

  const view = (x: (typeof waiting)[number]): RequestView => ({
    id: x.r.id,
    branchId: x.r.branchId,
    name: x.linkedName ?? x.name,
    role: x.role,
    employeeId: x.r.employeeId ?? x.linked,
    kind: x.r.kind,
    fromDate: x.r.fromDate,
    toDate: x.r.toDate,
    fromMin: x.r.fromMin,
    toMin: x.r.toMin,
    note: x.r.note,
    status: x.r.status,
    reviewedBy: x.reviewer,
    reviewedAt: x.r.reviewedAt?.toISOString() ?? null,
    reviewNote: x.r.reviewNote,
    createdAt: x.r.createdAt.toISOString(),
    shifts: 0,
    shift: null,
    away: [],
  });

  const pending = await Promise.all(
    waiting.map(async (x) => {
      const v = view(x);
      const days = await db
        .select({ employeeId: hrRoster.employeeId, name: hrEmployees.name, kind: hrRoster.kind, startMin: hrRoster.startMin, endMin: hrRoster.endMin })
        .from(hrRoster)
        .innerJoin(hrEmployees, eq(hrEmployees.id, hrRoster.employeeId))
        .where(
          and(
            gte(hrRoster.date, v.fromDate),
            lte(hrRoster.date, v.toDate),
            or(v.employeeId === null ? sql`false` : eq(hrRoster.employeeId, v.employeeId), and(eq(hrEmployees.branchId, v.branchId), eq(hrEmployees.active, true), inArray(hrRoster.kind, ["annual", "sick", "unpaid"]))),
          ),
        );
      const own = days.filter((d) => d.employeeId === v.employeeId && d.kind === "shift");
      const first = own[0];
      return {
        ...v,
        shifts: own.length,
        shift: v.kind === "departure" && first && first.startMin !== null && first.endMin !== null ? { startMin: first.startMin, endMin: first.endMin } : null,
        away: [...new Set(days.filter((d) => d.employeeId !== v.employeeId).map((d) => d.name))],
      };
    }),
  );
  return [...pending, ...past.map(view)];
}

export type AccountView = { id: number; name: string; role: (typeof staff.$inferSelect)["role"]; branchId: number | null };

/** Sign-ins an employee can be linked to. */
export async function listAccounts(branchId: number | null): Promise<AccountView[]> {
  return db
    .select({ id: staff.id, name: staff.name, role: staff.role, branchId: staff.branchId })
    .from(staff)
    .where(and(ne(staff.role, "owner"), eq(staff.active, true), branchId === null ? undefined : or(isNull(staff.branchId), eq(staff.branchId, branchId))))
    .orderBy(asc(staff.name));
}
