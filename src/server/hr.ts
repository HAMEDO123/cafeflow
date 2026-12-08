import "server-only";
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { attendanceCommands, attendanceDevices, attendanceDeviceUsers, attendancePunches, hrEmployees, hrRequests, hrRoster, hrShifts, staff } from "@/db/schema";
import { addDaysTo, attendanceDays, localMidnight, totalsOf, type DayResult, type RosterEntry, type Totals } from "@/lib/attendance-math";
import type { Actor } from "./actor";
import { emit } from "./bus";
import { conflict, forbidden, invalid, notFound } from "./errors";
import { inventorySites } from "./stock-reports";
import { businessDate } from "./time";

/**
 * HR: employees, rosters, manual corrections, devices and the attendance reports.
 * The owner works on every branch; a branch manager only on the branch they signed in to. Devices
 * (and file imports, which bypass them) are the owner's. Corrections keep who made them and why.
 */

/** A manager can correct the recent past only; older days are closed (the owner can still fix them). */
export const MANAGER_EDIT_DAYS = 7;

/** null = every branch (owner). */
export function hrScope(actor: Actor): number | null {
  if (actor.role === "owner") return null;
  if (actor.role === "manager" && actor.branchId !== null) return actor.branchId;
  throw forbidden("role_not_allowed");
}

function assertOwner(actor: Actor) {
  if (actor.role !== "owner") throw forbidden("role_not_allowed");
}

export function assertSite(actor: Actor, branchId: number | null) {
  const scope = hrScope(actor);
  if (scope !== null && scope !== branchId) throw forbidden("wrong_branch");
}

async function assertBranchExists(branchId: number) {
  if (!(await inventorySites()).some((s) => s.id === branchId)) throw invalid("invalid_input", "Unknown branch");
}

export function assertEditable(actor: Actor, date: string) {
  if (actor.role !== "owner" && date < addDaysTo(businessDate(), -MANAGER_EDIT_DAYS)) throw forbidden("hr_day_closed");
}

export async function employeeFor(actor: Actor, id: number) {
  const [row] = await db.select().from(hrEmployees).where(eq(hrEmployees.id, id));
  if (!row) throw notFound("employee");
  assertSite(actor, row.branchId);
  return row;
}

export const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d));
const id = z.number().int().positive();
const minutes = z.number().int().min(0).max(1439);
const optText = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => v || null);

// --- employees --------------------------------------------------------------------

export const employeeSchema = z.object({ name: z.string().trim().min(1).max(80), branchId: id, jobTitle: optText(60), phone: optText(30), staffId: id.nullable().optional() });
export const employeePatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  branchId: id.optional(),
  jobTitle: z.string().trim().max(60).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  staffId: id.nullable().optional(),
  active: z.boolean().optional(),
});

/** The sign-in must belong to that branch (or to every branch) and to nobody else. */
async function assertAccount(staffId: number, branchId: number, employeeId: number | null) {
  const [account] = await db.select().from(staff).where(eq(staff.id, staffId));
  if (!account || account.role === "owner" || (account.branchId !== null && account.branchId !== branchId)) throw invalid("invalid_input", "Unknown sign-in");
  const [taken] = await db.select({ id: hrEmployees.id }).from(hrEmployees).where(eq(hrEmployees.staffId, staffId));
  if (taken && taken.id !== employeeId) throw conflict("staff_linked");
}

export async function createEmployee(actor: Actor, input: z.infer<typeof employeeSchema>) {
  assertSite(actor, input.branchId);
  await assertBranchExists(input.branchId);
  if (input.staffId) await assertAccount(input.staffId, input.branchId, null);
  const [row] = await db.insert(hrEmployees).values(input).returning();
  return row;
}

export async function updateEmployee(actor: Actor, employeeId: number, patch: z.infer<typeof employeePatchSchema>) {
  const current = await employeeFor(actor, employeeId);
  if (patch.branchId !== undefined && patch.branchId !== current.branchId) {
    assertOwner(actor); // moving someone to another branch is the owner's call
    await assertBranchExists(patch.branchId);
  }
  if (!Object.keys(patch).length) return current;
  if (patch.staffId && patch.staffId !== current.staffId) await assertAccount(patch.staffId, patch.branchId ?? current.branchId, current.id);
  const [row] = await db
    .update(hrEmployees)
    .set({ ...patch, jobTitle: patch.jobTitle === undefined ? undefined : patch.jobTitle || null, phone: patch.phone === undefined ? undefined : patch.phone || null })
    .where(eq(hrEmployees.id, employeeId))
    .returning();
  // Someone who left has no more shifts to be absent from.
  if (row.staffId !== null && row.branchId !== current.branchId) await db.update(hrRequests).set({ branchId: row.branchId }).where(and(eq(hrRequests.staffId, row.staffId), eq(hrRequests.status, "pending")));
  if (patch.active === false) await db.delete(hrRoster).where(and(eq(hrRoster.employeeId, employeeId), gte(hrRoster.date, addDaysTo(businessDate(), 1))));
  return row;
}

// --- shifts and roster ------------------------------------------------------------

export const shiftSchema = z.object({ branchId: id, name: z.string().trim().min(1).max(40), startMin: minutes, endMin: minutes }).refine((s) => s.startMin !== s.endMin);
export const shiftPatchSchema = z.object({ name: z.string().trim().min(1).max(40).optional(), startMin: minutes.optional(), endMin: minutes.optional(), active: z.boolean().optional() });

export async function createShift(actor: Actor, input: z.infer<typeof shiftSchema>) {
  assertSite(actor, input.branchId);
  await assertBranchExists(input.branchId);
  const [row] = await db.insert(hrShifts).values(input).returning();
  return row;
}

/** New hours apply to days from tomorrow on; today and the past keep the hours they were planned with. */
export async function updateShift(actor: Actor, shiftId: number, patch: z.infer<typeof shiftPatchSchema>) {
  const [current] = await db.select().from(hrShifts).where(eq(hrShifts.id, shiftId));
  if (!current) throw notFound("shift");
  assertSite(actor, current.branchId);
  const next = { ...current, ...patch };
  if (next.startMin === next.endMin) throw invalid("invalid_input");
  return db.transaction(async (tx) => {
    const [row] = await tx.update(hrShifts).set({ name: next.name, startMin: next.startMin, endMin: next.endMin, active: next.active }).where(eq(hrShifts.id, shiftId)).returning();
    if (next.startMin !== current.startMin || next.endMin !== current.endMin) {
      await tx
        .update(hrRoster)
        .set({ startMin: next.startMin, endMin: next.endMin, setBy: actor.staffId, updatedAt: new Date() })
        .where(and(eq(hrRoster.shiftId, shiftId), gte(hrRoster.date, addDaysTo(businessDate(), 1))));
    }
    return row;
  });
}

export const rosterSchema = z.object({ employeeId: id, date: dateStr, kind: z.enum(["shift", "off", "annual", "sick", "unpaid", "clear"]), shiftId: id.optional() });

export async function setRoster(actor: Actor, input: z.infer<typeof rosterSchema>) {
  const employee = await employeeFor(actor, input.employeeId);
  assertEditable(actor, input.date);
  if (input.kind === "clear") {
    await db.delete(hrRoster).where(and(eq(hrRoster.employeeId, employee.id), eq(hrRoster.date, input.date)));
    return { ok: true };
  }
  let hours: { shiftId: number | null; startMin: number | null; endMin: number | null } = { shiftId: null, startMin: null, endMin: null };
  if (input.kind === "shift") {
    const [s] = input.shiftId ? await db.select().from(hrShifts).where(eq(hrShifts.id, input.shiftId)) : [];
    if (!s || s.branchId !== employee.branchId || !s.active) throw invalid("invalid_input", "Unknown shift");
    hours = { shiftId: s.id, startMin: s.startMin, endMin: s.endMin };
  }
  const values = { kind: input.kind, ...hours, setBy: actor.staffId, updatedAt: new Date() };
  await db
    .insert(hrRoster)
    .values({ employeeId: employee.id, date: input.date, ...values })
    .onConflictDoUpdate({ target: [hrRoster.employeeId, hrRoster.date], set: values });
  return { ok: true };
}

export const copyWeekSchema = z.object({ branchId: id, weekStart: dateStr, weeks: z.number().int().min(1).max(12) });

/** Repeats a week's shifts and days off on the next weeks. Filled days and leaves are left alone. */
export async function copyWeek(actor: Actor, input: z.infer<typeof copyWeekSchema>) {
  assertSite(actor, input.branchId);
  const rows = await db
    .select({ r: hrRoster, shift: hrShifts })
    .from(hrRoster)
    .innerJoin(hrEmployees, eq(hrEmployees.id, hrRoster.employeeId))
    .leftJoin(hrShifts, eq(hrShifts.id, hrRoster.shiftId))
    .where(and(eq(hrEmployees.branchId, input.branchId), eq(hrEmployees.active, true), gte(hrRoster.date, input.weekStart), lt(hrRoster.date, addDaysTo(input.weekStart, 7)), inArray(hrRoster.kind, ["shift", "off"])));
  const today = businessDate();
  const values = [];
  for (let w = 1; w <= input.weeks; w++)
    for (const { r, shift } of rows) {
      if (r.kind === "shift" && shift && !shift.active) continue; // no longer used
      const date = addDaysTo(r.date, w * 7);
      if (date >= today) values.push({ employeeId: r.employeeId, date, kind: r.kind, shiftId: r.shiftId, startMin: shift?.startMin ?? r.startMin, endMin: shift?.endMin ?? r.endMin, setBy: actor.staffId });
    }
  if (!values.length) return { added: 0 };
  const added = await db.insert(hrRoster).values(values).onConflictDoNothing().returning({ d: hrRoster.date });
  return { added: added.length };
}

// --- manual corrections -----------------------------------------------------------

export const manualPunchSchema = z.object({ employeeId: id, date: dateStr, time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), note: z.string().trim().min(2).max(200) });
export const voidSchema = z.object({ note: z.string().trim().min(2).max(200) });

export async function addManualPunch(actor: Actor, input: z.infer<typeof manualPunchSchema>) {
  const employee = await employeeFor(actor, input.employeeId);
  assertEditable(actor, input.date);
  const at = new Date(`${input.date}T${input.time}:00+03:00`);
  if (at.getTime() > Date.now()) throw invalid("hr_future_punch");
  const [row] = await db.insert(attendancePunches).values({ branchId: employee.branchId, employeeId: employee.id, at, source: "manual", note: input.note, createdBy: actor.staffId }).returning();
  emit({ type: "attendance.punch", branchId: employee.branchId });
  return row;
}

/** Takes a punch out of the calculation. It stays in the record, with who removed it and why. */
export async function voidPunch(actor: Actor, punchId: number, note: string) {
  const [p] = await db.select().from(attendancePunches).where(eq(attendancePunches.id, punchId));
  if (!p || p.employeeId === null) throw notFound("punch");
  const employee = await employeeFor(actor, p.employeeId);
  assertEditable(actor, businessDate(p.at));
  const [row] = await db
    .update(attendancePunches)
    .set({ voidedAt: new Date(), voidedBy: actor.staffId, voidNote: note })
    .where(and(eq(attendancePunches.id, punchId), isNull(attendancePunches.voidedAt)))
    .returning();
  if (!row) throw conflict("punch_voided");
  emit({ type: "attendance.punch", branchId: employee.branchId });
  return row;
}

// --- devices ----------------------------------------------------------------------

export const SERIAL_RE = /^[A-Za-z0-9_-]{4,40}$/;
export const deviceSchema = z.object({ serial: z.string().trim().regex(SERIAL_RE), name: z.string().trim().max(60).default(""), branchId: id });
export const devicePatchSchema = z.object({ name: z.string().trim().max(60).optional(), branchId: id.optional(), active: z.boolean().optional() });

export async function createDevice(actor: Actor, input: z.infer<typeof deviceSchema>) {
  assertOwner(actor);
  await assertBranchExists(input.branchId);
  const [row] = await db.insert(attendanceDevices).values({ ...input, active: true }).onConflictDoNothing().returning();
  if (!row) throw conflict("device_exists");
  await queueCommands(row.id, ["DATA QUERY USERINFO"]);
  return row;
}

export async function updateDevice(actor: Actor, deviceId: number, patch: z.infer<typeof devicePatchSchema>) {
  assertOwner(actor);
  const [current] = await db.select().from(attendanceDevices).where(eq(attendanceDevices.id, deviceId));
  if (!current) throw notFound("device");
  if (patch.branchId !== undefined) await assertBranchExists(patch.branchId);
  if (patch.active && (patch.branchId ?? current.branchId) === null) throw invalid("branch_required");
  if (!Object.keys(patch).length) return current;
  const [row] = await db.update(attendanceDevices).set(patch).where(eq(attendanceDevices.id, deviceId)).returning();
  if (patch.active && !current.active) await queueCommands(deviceId, ["DATA QUERY USERINFO"]);
  return row;
}

async function queueCommands(deviceId: number, commands: string[]) {
  await db.insert(attendanceCommands).values(commands.map((command) => ({ deviceId, command })));
}

/** Asks the device for its user list and the punches of the last 60 days (duplicates are ignored). */
export async function syncDevice(actor: Actor, deviceId: number) {
  assertOwner(actor);
  const [d] = await db.select().from(attendanceDevices).where(eq(attendanceDevices.id, deviceId));
  if (!d || !d.active) throw notFound("device");
  await db.update(attendanceDevices).set({ stamp: "0" }).where(eq(attendanceDevices.id, deviceId));
  await db.delete(attendanceCommands).where(and(eq(attendanceCommands.deviceId, deviceId), isNull(attendanceCommands.doneAt)));
  const today = businessDate();
  await queueCommands(deviceId, ["DATA QUERY USERINFO", `DATA QUERY ATTLOG StartTime=${addDaysTo(today, -60)} 00:00:00\tEndTime=${addDaysTo(today, 1)} 23:59:59`]);
  return { ok: true };
}

export const linkSchema = z.object({ deviceId: id, code: z.string().min(1).max(24), employeeId: id.nullable(), createName: z.string().trim().min(1).max(80).optional() });

/** Says whose number this is on that device; past punches under the number follow. */
export async function linkDeviceUser(actor: Actor, input: z.infer<typeof linkSchema>) {
  const [device] = await db.select().from(attendanceDevices).where(eq(attendanceDevices.id, input.deviceId));
  if (!device || device.branchId === null) throw notFound("device");
  assertSite(actor, device.branchId);
  const branchId = device.branchId;
  const [user] = await db.select().from(attendanceDeviceUsers).where(and(eq(attendanceDeviceUsers.deviceId, device.id), eq(attendanceDeviceUsers.code, input.code)));
  if (!user) throw notFound("device_user");
  // Re-assigning a number moves every past punch under it: only the owner may do that.
  if (user.employeeId !== null && user.employeeId !== input.employeeId) assertOwner(actor);
  if (input.employeeId !== null) await employeeFor(actor, input.employeeId);
  await db.transaction(async (tx) => {
    let employeeId = input.employeeId;
    if (employeeId === null && input.createName) {
      const [e] = await tx.insert(hrEmployees).values({ name: input.createName, branchId }).returning({ id: hrEmployees.id });
      employeeId = e.id;
    }
    const where = and(eq(attendanceDeviceUsers.deviceId, device.id), eq(attendanceDeviceUsers.code, input.code));
    await tx.update(attendanceDeviceUsers).set({ employeeId }).where(where);
    await tx
      .update(attendancePunches)
      .set({ employeeId })
      .where(and(eq(attendancePunches.deviceId, device.id), eq(attendancePunches.code, input.code)));
  });
  emit({ type: "attendance.punch", branchId });
  return { ok: true };
}

// --- views ------------------------------------------------------------------------

export type HrEmployee = { id: number; name: string; branchId: number; jobTitle: string | null; phone: string | null; staffId: number | null; active: boolean };
export type HrShift = { id: number; branchId: number; name: string; startMin: number; endMin: number; active: boolean };
export type HrRosterRow = RosterEntry & { employeeId: number; shiftId: number | null };
export type AttendanceRow = { employee: HrEmployee; days: DayResult[]; totals: Totals; manual: number; otherBranches: number[] };

export async function listEmployees(branchId: number | null): Promise<HrEmployee[]> {
  return db
    .select({ id: hrEmployees.id, name: hrEmployees.name, branchId: hrEmployees.branchId, jobTitle: hrEmployees.jobTitle, phone: hrEmployees.phone, staffId: hrEmployees.staffId, active: hrEmployees.active })
    .from(hrEmployees)
    .where(branchId === null ? undefined : eq(hrEmployees.branchId, branchId))
    .orderBy(desc(hrEmployees.active), asc(hrEmployees.name));
}

export async function listShifts(branchId: number | null): Promise<HrShift[]> {
  return db
    .select({ id: hrShifts.id, branchId: hrShifts.branchId, name: hrShifts.name, startMin: hrShifts.startMin, endMin: hrShifts.endMin, active: hrShifts.active })
    .from(hrShifts)
    .where(branchId === null ? undefined : eq(hrShifts.branchId, branchId))
    .orderBy(asc(hrShifts.startMin), asc(hrShifts.id));
}

export async function listRoster(branchId: number | null, from: string, to: string): Promise<HrRosterRow[]> {
  return db
    .select({ employeeId: hrRoster.employeeId, date: hrRoster.date, kind: hrRoster.kind, shiftId: hrRoster.shiftId, startMin: hrRoster.startMin, endMin: hrRoster.endMin })
    .from(hrRoster)
    .innerJoin(hrEmployees, eq(hrEmployees.id, hrRoster.employeeId))
    .where(and(branchId === null ? undefined : eq(hrEmployees.branchId, branchId), gte(hrRoster.date, from), lt(hrRoster.date, addDaysTo(to, 1))));
}

/** Attendance of every employee (active, or with activity in the range) of a branch, or of all. */
export async function attendance(branchId: number | null, from: string, to: string, employeeId?: number): Promise<AttendanceRow[]> {
  const now = Date.now();
  const employees = (await listEmployees(branchId)).filter((e) => employeeId === undefined || e.id === employeeId);
  if (!employees.length) return [];
  const ids = employees.map((e) => e.id);
  const [roster, departures, punches] = await Promise.all([
    listRoster(branchId, addDaysTo(from, -1), addDaysTo(to, 1)),
    db
      .select({ employeeId: hrRequests.employeeId, date: hrRequests.fromDate, fromMin: hrRequests.fromMin, toMin: hrRequests.toMin })
      .from(hrRequests)
      .where(and(inArray(hrRequests.employeeId, ids), eq(hrRequests.kind, "departure"), eq(hrRequests.status, "approved"), gte(hrRequests.fromDate, from), lt(hrRequests.fromDate, addDaysTo(to, 1)))),
    db
      .select({ employeeId: attendancePunches.employeeId, at: attendancePunches.at, source: attendancePunches.source, branchId: attendancePunches.branchId })
      .from(attendancePunches)
      .where(
        and(
          inArray(attendancePunches.employeeId, ids),
          isNull(attendancePunches.voidedAt),
          gte(attendancePunches.at, new Date(localMidnight(addDaysTo(from, -1)))),
          lt(attendancePunches.at, new Date(localMidnight(addDaysTo(to, 2)))),
        ),
      ),
  ]);
  const start = localMidnight(from);
  const end = localMidnight(addDaysTo(to, 1)) + 4 * 3600_000;
  return employees
    .map((employee) => {
      const mine = punches.filter((p) => p.employeeId === employee.id);
      const inRange = mine.filter((p) => p.at.getTime() >= start && p.at.getTime() < end);
      const days = attendanceDays(
        from,
        to,
        roster.filter((r) => r.employeeId === employee.id),
        mine.map((p) => p.at.getTime()),
        now,
        departures.flatMap((d) => (d.employeeId === employee.id && d.fromMin !== null && d.toMin !== null ? [{ date: d.date, fromMin: d.fromMin, toMin: d.toMin }] : [])),
      );
      return {
        employee,
        days,
        totals: totalsOf(days),
        manual: inRange.filter((p) => p.source === "manual").length,
        otherBranches: [...new Set(inRange.map((p) => p.branchId))].filter((b) => b !== employee.branchId),
      };
    })
    .filter((r) => r.employee.active || r.totals.present > 0 || r.totals.scheduled > 0);
}

export type PunchRow = { id: number; at: string; source: "device" | "import" | "manual"; branchId: number; note: string | null; by: string | null; /** the device sent it days after it happened */ lateUpload: boolean; voidedAt: string | null; voidedBy: string | null; voidNote: string | null };

/** Every punch of an employee in the range, removed ones included. */
export async function employeePunches(employeeId: number, from: string, to: string): Promise<PunchRow[]> {
  const rows = await db.execute<{ id: number; at: Date; source: PunchRow["source"]; branch_id: number; note: string | null; by: string | null; late: boolean; voided_at: Date | null; voided_by: string | null; void_note: string | null }>(sql`
    select p.id, p.at, p.source, p.branch_id, p.note, s.name as by, (p.source = 'device' and p.created_at - p.at > interval '3 days') as late, p.voided_at, v.name as voided_by, p.void_note
    from attendance_punches p left join staff s on s.id = p.created_by left join ${staff} v on v.id = p.voided_by
    where p.employee_id = ${employeeId} and p.at >= ${new Date(localMidnight(from)).toISOString()}::timestamptz
      and p.at < ${new Date(localMidnight(addDaysTo(to, 1)) + 12 * 3600_000).toISOString()}::timestamptz
    order by p.at`);
  return rows.rows.map((r) => ({
    id: r.id,
    at: new Date(r.at).toISOString(),
    source: r.source,
    branchId: r.branch_id,
    note: r.note,
    by: r.by,
    lateUpload: r.late,
    voidedAt: r.voided_at ? new Date(r.voided_at).toISOString() : null,
    voidedBy: r.voided_by,
    voidNote: r.void_note,
  }));
}

/** Raw database timestamps are not readable by every browser (Safari). */
const isoDates = (rows: Record<string, unknown>[], keys: string[]): unknown => rows.map((r) => ({ ...r, ...Object.fromEntries(keys.map((k) => [k, r[k] ? new Date(r[k] as string).toISOString() : null])) }));

export type DeviceView = { id: number; serial: string; name: string; branchId: number | null; active: boolean; firmware: string | null; lastSeenAt: string | null; lastIp: string | null; users: number; unlinked: number; lastPunchAt: string | null; pendingCommands: number };

export async function listDevices(branchId: number | null): Promise<DeviceView[]> {
  const rows = await db.execute<Record<string, never>>(sql`
    select d.id, d.serial, d.name, d.branch_id as "branchId", d.active, d.firmware, d.last_seen_at as "lastSeenAt", d.last_ip as "lastIp",
      (select count(*)::int from attendance_device_users u where u.device_id = d.id) as users,
      (select count(*)::int from attendance_device_users u where u.device_id = d.id and u.employee_id is null) as unlinked,
      (select max(p.at) from attendance_punches p where p.device_id = d.id) as "lastPunchAt",
      (select count(*)::int from attendance_commands c where c.device_id = d.id and c.done_at is null) as "pendingCommands"
    from attendance_devices d
    where ${branchId === null ? sql`true` : sql`d.branch_id = ${branchId}`}
    order by d.active, d.branch_id, d.id`);
  return isoDates(rows.rows, ["lastSeenAt", "lastPunchAt"]) as DeviceView[];
}

export type DeviceUserView = { deviceId: number; branchId: number; code: string; name: string | null; employeeId: number | null; punches: number; lastAt: string | null };

export async function listDeviceUsers(branchId: number | null): Promise<DeviceUserView[]> {
  const rows = await db.execute<Record<string, never>>(sql`
    select u.device_id as "deviceId", d.branch_id as "branchId", u.code, u.name, u.employee_id as "employeeId",
      count(p.id)::int as punches, max(p.at) as "lastAt"
    from attendance_device_users u join attendance_devices d on d.id = u.device_id
    left join attendance_punches p on p.device_id = u.device_id and p.code = u.code
    where d.branch_id is not null and ${branchId === null ? sql`true` : sql`d.branch_id = ${branchId}`}
    group by u.device_id, d.branch_id, u.code, u.name, u.employee_id
    order by d.branch_id, length(u.code), u.code`);
  return isoDates(rows.rows, ["lastAt"]) as DeviceUserView[];
}
