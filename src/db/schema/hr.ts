import { sql } from "drizzle-orm";
import { boolean, date, index, integer, jsonb, pgEnum, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { branches } from "./branches";
import { staff } from "./staff";

/**
 * HR: employees, rosters and attendance.
 *
 * Employees are separate from `staff` (app sign-ins): a cleaner or driver has no PIN, and a shared
 * sign-in is not a person. Punches come from the attendance device of each branch, from a file
 * exported by the device, or are typed by a manager (always marked as manual, never deleted).
 */
export const rosterKind = pgEnum("roster_kind", ["shift", "off", "annual", "sick", "unpaid"]);
export const punchSource = pgEnum("punch_source", ["device", "import", "manual"]);
/** departure = leaving for part of a shift (late start, early finish or in the middle). */
export const hrRequestKind = pgEnum("hr_request_kind", ["annual", "sick", "unpaid", "departure"]);
export const hrRequestStatus = pgEnum("hr_request_status", ["pending", "approved", "rejected", "cancelled"]);

export const hrEmployees = pgTable(
  "hr_employees",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    name: text().notNull(),
    branchId: integer()
      .notNull()
      .references(() => branches.id),
    jobTitle: text(),
    phone: text(),
    /** The sign-in this person uses in the portals, when they have one (their requests come through it). */
    staffId: integer().references(() => staff.id, { onDelete: "set null" }),
    active: boolean().notNull().default(true),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("hr_employees_branch_idx").on(t.branchId), uniqueIndex("hr_employees_staff_uq").on(t.staffId)],
);

/** Named working hours of a branch. Minutes from midnight; end <= start means it ends the next day. */
export const hrShifts = pgTable(
  "hr_shifts",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    branchId: integer()
      .notNull()
      .references(() => branches.id),
    name: text().notNull(),
    startMin: smallint().notNull(),
    endMin: smallint().notNull(),
    active: boolean().notNull().default(true),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("hr_shifts_branch_idx").on(t.branchId)],
);

/**
 * The roster: one row per employee per date. The hours are copied from the shift, so changing a
 * shift later never rewrites past lateness.
 */
export const hrRoster = pgTable(
  "hr_roster",
  {
    employeeId: integer()
      .notNull()
      .references(() => hrEmployees.id, { onDelete: "cascade" }),
    date: date({ mode: "string" }).notNull(),
    kind: rosterKind().notNull(),
    shiftId: integer().references(() => hrShifts.id, { onDelete: "set null" }),
    startMin: smallint(),
    endMin: smallint(),
    setBy: integer().references(() => staff.id, { onDelete: "set null" }),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.employeeId, t.date] }), index("hr_roster_date_idx").on(t.date)],
);

/** What a roster day was before an approved leave replaced it (null = nothing was planned). */
export type RosterBefore = { date: string; before: { kind: (typeof rosterKind.enumValues)[number]; shiftId: number | null; startMin: number | null; endMin: number | null } | null };

/**
 * Leave and departure requests, sent by people from their own portal to their branch's manager (a
 * manager's go to the owner). An approved leave is written to the roster; an approved departure is
 * read by the attendance calculation. A departure's minutes run from its date's midnight; to <= from
 * ends the next day.
 */
export const hrRequests = pgTable(
  "hr_requests",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    staffId: integer()
      .notNull()
      .references(() => staff.id, { onDelete: "cascade" }),
    branchId: integer()
      .notNull()
      .references(() => branches.id),
    /** Whose roster it changed (set when approved). */
    employeeId: integer().references(() => hrEmployees.id, { onDelete: "set null" }),
    kind: hrRequestKind().notNull(),
    fromDate: date({ mode: "string" }).notNull(),
    toDate: date({ mode: "string" }).notNull(),
    fromMin: smallint(),
    toMin: smallint(),
    note: text(),
    status: hrRequestStatus().notNull().default("pending"),
    reviewedBy: integer().references(() => staff.id, { onDelete: "set null" }),
    reviewedAt: timestamp({ withTimezone: true }),
    reviewNote: text(),
    /** Roster days the approval replaced, to put back if it is revoked. */
    replaced: jsonb().$type<RosterBefore[]>(),
    /** When the person saw the decision. */
    seenAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("hr_requests_branch_idx").on(t.branchId, t.status), index("hr_requests_staff_idx").on(t.staffId, t.createdAt), index("hr_requests_employee_idx").on(t.employeeId, t.fromDate)],
);

/** branchId null = a device that called in but the owner has not accepted yet (its data is refused). */
export const attendanceDevices = pgTable(
  "attendance_devices",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    serial: text().notNull(),
    name: text().notNull().default(""),
    branchId: integer().references(() => branches.id),
    active: boolean().notNull().default(false),
    /** Last ATTLOG stamp the device reported; "0" makes it upload its whole history again. */
    stamp: text().notNull().default("0"),
    firmware: text(),
    lastSeenAt: timestamp({ withTimezone: true }),
    lastIp: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("attendance_devices_serial_uq").on(t.serial)],
);

/** A number enrolled on a device, and the employee it belongs to (null = not linked yet). */
export const attendanceDeviceUsers = pgTable(
  "attendance_device_users",
  {
    deviceId: integer()
      .notNull()
      .references(() => attendanceDevices.id, { onDelete: "cascade" }),
    code: text().notNull(),
    name: text(),
    employeeId: integer().references(() => hrEmployees.id, { onDelete: "set null" }),
  },
  (t) => [primaryKey({ columns: [t.deviceId, t.code] }), index("attendance_device_users_employee_idx").on(t.employeeId)],
);

/** Commands waiting for a device; it collects them when it polls. */
export const attendanceCommands = pgTable(
  "attendance_commands",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    deviceId: integer()
      .notNull()
      .references(() => attendanceDevices.id, { onDelete: "cascade" }),
    command: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp({ withTimezone: true }),
    doneAt: timestamp({ withTimezone: true }),
    result: text(),
  },
  (t) => [index("attendance_commands_device_idx").on(t.deviceId, t.sentAt)],
);

export const attendancePunches = pgTable(
  "attendance_punches",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    /** Where it happened (the device's branch). */
    branchId: integer()
      .notNull()
      .references(() => branches.id),
    deviceId: integer().references(() => attendanceDevices.id),
    code: text(),
    employeeId: integer().references(() => hrEmployees.id),
    at: timestamp({ withTimezone: true }).notNull(),
    source: punchSource().notNull(),
    note: text(),
    createdBy: integer().references(() => staff.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    voidedAt: timestamp({ withTimezone: true }),
    voidedBy: integer().references(() => staff.id, { onDelete: "set null" }),
    voidNote: text(),
  },
  (t) => [
    uniqueIndex("attendance_punches_device_uq").on(t.deviceId, t.code, t.at).where(sql`${t.deviceId} is not null`),
    index("attendance_punches_employee_idx").on(t.employeeId, t.at),
    index("attendance_punches_branch_idx").on(t.branchId, t.at),
  ],
);

export type RosterKind = (typeof rosterKind.enumValues)[number];
export type PunchSource = (typeof punchSource.enumValues)[number];
