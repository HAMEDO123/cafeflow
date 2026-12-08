/**
 * Attendance devices (ZKTeco push), rosters, corrections and who may do what (cafeflow_test).
 */
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import { attendanceCommands, attendanceDevices, attendanceDeviceUsers, attendancePunches, branches, hrRoster, staff } from "@/db/schema";
import { addDaysTo, localDate } from "@/lib/attendance-math";
import type { Actor } from "@/server/actor";
import { handleIclock, importPunches, parsePunches, parseUsers } from "@/server/attendance-device";
import { addManualPunch, attendance, copyWeek, createDevice, createEmployee, createShift, hrScope, linkDeviceUser, listDeviceUsers, setRoster, syncDevice, updateDevice, updateEmployee, updateShift, voidPunch } from "@/server/hr";
import { businessDate } from "@/server/time";

const run = Date.now().toString(36).toUpperCase();
const SN = `TEST${run}`;
let owner: Actor, manager: Actor, other: Actor, waiter: Actor;
let b1: number, b2: number;
const today = businessDate();
const yesterday = addDaysTo(today, -1);
const code = (err: unknown) => (err as { code?: string }).code;
const fails = async (p: Promise<unknown>) => code(await p.then(() => ({ code: "no error" }), (e) => e));

const call = (method: string, path: string, body?: string | Uint8Array) =>
  handleIclock(new Request(`http://cafeflow.test/iclock/${path}`, { method, body: body as BodyInit | undefined, headers: { "cf-connecting-ip": "203.0.113.9" } }), [path.split("?")[0]]);

beforeAll(async () => {
  const stores = await db.select().from(branches).where(eq(branches.kind, "store")).orderBy(branches.id).limit(2);
  [b1, b2] = stores.map((b) => b.id);
  const [o] = await db.select().from(staff).where(eq(staff.role, "owner")).limit(1);
  owner = { staffId: o.id, role: "owner", branchId: null };
  manager = { staffId: o.id, role: "manager", branchId: b1 };
  other = { staffId: o.id, role: "manager", branchId: b2 };
  waiter = { staffId: o.id, role: "waiter", branchId: b1 };
});

describe("parsing", () => {
  it("reads device lines, USB exports and CSV; drops junk and impossible dates", () => {
    const rows = parsePunches(
      ["12\t2026-11-20 08:01:02\t0\t1\t0\t0", "   7\t2026-11-20 16:05:00\t1\t0\t1\t0", "15,20/11/2026 9:30", '"A-9","2026-11-20 10:00:00"', "EmpCode,Date", "", "3\t2000-01-01 00:00:00", "4\t2099-01-01 00:00:00", "5\t2026-13-40 08:00:00"].join("\r\n"),
      Date.parse("2026-11-21T00:00:00Z"),
    );
    expect(rows.map((r) => [r.code, r.at.toISOString()])).toEqual([
      ["12", "2026-11-20T05:01:02.000Z"],
      ["7", "2026-11-20T13:05:00.000Z"],
      ["15", "2026-11-20T06:30:00.000Z"],
      ["A-9", "2026-11-20T07:00:00.000Z"],
    ]);
  });
  it("keeps only the number and name of enrolled users", () => {
    expect(parseUsers("USER PIN=5\tName=أحمد علي\tPri=0\tPasswd=1234\tCard=99\nFP PIN=5\tFID=1\tTMP=xxxx\nUSER PIN=6\tName=\tPri=0")).toEqual([
      { code: "5", name: "أحمد علي" },
      { code: "6", name: null },
    ]);
  });
});

describe("device connection", () => {
  it("an unknown device is refused, stores nothing, and is listed for the owner", async () => {
    const res = await call("POST", `cdata?SN=${SN}&table=ATTLOG&Stamp=1`, `1\t${yesterday} 08:00:00\t0\t1`);
    expect(res.status).toBe(403);
    const [d] = await db.select().from(attendanceDevices).where(eq(attendanceDevices.serial, SN));
    expect(d).toMatchObject({ branchId: null, active: false, lastIp: "203.0.113.9" });
    expect(await db.select().from(attendancePunches).where(eq(attendancePunches.deviceId, d.id))).toHaveLength(0);
    expect((await call("GET", "getrequest?SN=../x")).status).toBe(400);
  });

  it("only the owner accepts devices", async () => {
    const [d] = await db.select().from(attendanceDevices).where(eq(attendanceDevices.serial, SN));
    expect(await fails(updateDevice(manager, d.id, { branchId: b1, active: true }))).toBe("role_not_allowed");
    expect(await fails(createDevice(manager, { serial: "ABCD1", name: "", branchId: b1 }))).toBe("role_not_allowed");
    expect(await fails(updateDevice(owner, d.id, { active: true }))).toBe("branch_required");
    await updateDevice(owner, d.id, { branchId: b1, active: true });
  });

  it("hello, commands, users and punches; resending changes nothing", async () => {
    const [d] = await db.select().from(attendanceDevices).where(eq(attendanceDevices.serial, SN));
    const hello = await (await call("GET", `cdata?SN=${SN}&options=all`)).text();
    expect(hello).toContain(`GET OPTION FROM: ${SN}`);
    expect(hello).toContain("ATTLOGStamp=0");
    expect(hello).toContain("TimeZone=3");

    const cmd = await (await call("GET", `getrequest?SN=${SN}&INFO=Ver 8.0.1,3,1`)).text();
    const id = /^C:(\d+):DATA QUERY USERINFO/.exec(cmd)![1];
    expect(await (await call("GET", `getrequest?SN=${SN}`)).text()).toBe("OK"); // not sent twice
    await call("POST", `devicecmd?SN=${SN}`, `ID=${id}&Return=0&CMD=DATA`);
    expect((await db.select().from(attendanceCommands).where(eq(attendanceCommands.id, Number(id))))[0]).toMatchObject({ result: "0" });

    await call("POST", `cdata?SN=${SN}&table=OPERLOG&Stamp=1`, "USER PIN=1\tName=Sara\tPri=0\tPasswd=55\tCard=1\nFP PIN=1\tFID=0\tTMP=AAAA");
    const body = `1\t${yesterday} 08:25:00\t0\t1\t0\n1\t${yesterday} 16:00:00\t0\t1\t0\n2\t${yesterday} 09:00:00\t0\t15\t0\n`;
    for (let i = 0; i < 2; i++) expect(await (await call("POST", `cdata?SN=${SN}&table=ATTLOG&Stamp=77`, body)).text()).toBe("OK: 3");
    expect(await db.select().from(attendancePunches).where(eq(attendancePunches.deviceId, d.id))).toHaveLength(3);
    expect(await (await call("GET", `cdata?SN=${SN}&options=all`)).text()).toContain("ATTLOGStamp=77");
    const users = (await listDeviceUsers(b1)).filter((u) => u.deviceId === d.id);
    expect(users.map((u) => [u.code, u.name, u.punches])).toEqual([
      ["1", "Sara", 2],
      ["2", null, 1],
    ]);
    await syncDevice(owner, d.id);
    expect(await (await call("GET", `getrequest?SN=${SN}`)).text()).toMatch(/DATA QUERY ATTLOG StartTime=\d{4}-\d\d-\d\d 00:00:00\tEndTime=/);
  });

  it("windows-1256 names from older Arabic firmware", async () => {
    const bytes = new Uint8Array([...new TextEncoder().encode("USER PIN=3\tName="), 0xda, 0xe3, 0xd1, ...new TextEncoder().encode("\tPri=0")]);
    await call("POST", `cdata?SN=${SN}&table=OPERLOG`, bytes);
    const [u] = await db.select().from(attendanceDeviceUsers).innerJoin(attendanceDevices, eq(attendanceDevices.id, attendanceDeviceUsers.deviceId)).where(and(eq(attendanceDevices.serial, SN), eq(attendanceDeviceUsers.code, "3")));
    expect(u.attendance_device_users.name).toBe("عمر");
  });

  it("a switched-off device is refused", async () => {
    const [d] = await db.select().from(attendanceDevices).where(eq(attendanceDevices.serial, SN));
    await updateDevice(owner, d.id, { active: false });
    expect((await call("POST", `cdata?SN=${SN}&table=ATTLOG`, `1\t${yesterday} 10:00:00`)).status).toBe(403);
    await updateDevice(owner, d.id, { active: true });
  });
});

describe("linking, roster and reports", () => {
  let sara: number, shiftId: number, deviceId: number;

  it("linking moves past punches; a manager can't link another branch or re-assign", async () => {
    const [d] = await db.select().from(attendanceDevices).where(eq(attendanceDevices.serial, SN));
    deviceId = d.id;
    expect(await fails(linkDeviceUser(other, { deviceId, code: "1", employeeId: null, createName: "x" }))).toBe("wrong_branch");
    const foreign = await createEmployee(other, { name: "Foreign", branchId: b2, jobTitle: null, phone: null });
    expect(await fails(linkDeviceUser(manager, { deviceId, code: "1", employeeId: foreign.id }))).toBe("wrong_branch");
    await linkDeviceUser(manager, { deviceId, code: "1", employeeId: null, createName: `Sara ${run}` });
    sara = (await listDeviceUsers(b1)).find((u) => u.deviceId === deviceId && u.code === "1")!.employeeId!;
    const punches = await db.select().from(attendancePunches).where(eq(attendancePunches.employeeId, sara));
    expect(punches).toHaveLength(2);
    expect(await fails(linkDeviceUser(manager, { deviceId, code: "1", employeeId: null }))).toBe("role_not_allowed");
  });

  it("late, worked hours and roster by branch", async () => {
    expect(await fails(createShift(manager, { branchId: b2, name: "x", startMin: 0, endMin: 60 }))).toBe("wrong_branch");
    shiftId = (await createShift(manager, { branchId: b1, name: "Morning", startMin: 480, endMin: 960 })).id;
    await setRoster(manager, { employeeId: sara, date: yesterday, kind: "shift", shiftId });
    expect(await fails(setRoster(other, { employeeId: sara, date: today, kind: "off" }))).toBe("wrong_branch");
    const [row] = await attendance(b1, yesterday, yesterday, sara);
    expect(row.days[0]).toMatchObject({ status: "done", lateMin: 25, workedMin: 455, scheduledMin: 480 });
    expect((await attendance(b2, yesterday, yesterday)).some((r) => r.employee.id === sara)).toBe(false);
  });

  it("changing a shift never rewrites today or the past", async () => {
    const tomorrow = addDaysTo(today, 1);
    await setRoster(manager, { employeeId: sara, date: tomorrow, kind: "shift", shiftId });
    await updateShift(manager, shiftId, { startMin: 600, endMin: 1080 });
    const rows = await db.select().from(hrRoster).where(eq(hrRoster.employeeId, sara));
    expect(rows.find((r) => r.date === yesterday)).toMatchObject({ startMin: 480 });
    expect(rows.find((r) => r.date === tomorrow)).toMatchObject({ startMin: 600 });
  });

  it("repeating a week fills empty days only and skips leaves", async () => {
    const week = addDaysTo(today, 14);
    await setRoster(manager, { employeeId: sara, date: week, kind: "shift", shiftId });
    await setRoster(manager, { employeeId: sara, date: addDaysTo(week, 1), kind: "sick" });
    await setRoster(manager, { employeeId: sara, date: addDaysTo(week, 2), kind: "off" });
    await setRoster(manager, { employeeId: sara, date: addDaysTo(week, 9), kind: "annual" });
    expect(await copyWeek(manager, { branchId: b1, weekStart: week, weeks: 1 })).toEqual({ added: 1 });
    expect(await fails(copyWeek(other, { branchId: b1, weekStart: week, weeks: 1 }))).toBe("wrong_branch");
  });

  it("manual punches and removals are kept with their author and reason", async () => {
    const p = await addManualPunch(manager, { employeeId: sara, date: yesterday, time: "17:00", note: "forgot" });
    expect(p).toMatchObject({ source: "manual", createdBy: manager.staffId, note: "forgot" });
    expect((await attendance(b1, yesterday, yesterday, sara))[0].manual).toBe(1);
    expect(await fails(voidPunch(other, p.id, "no"))).toBe("wrong_branch");
    const v = await voidPunch(manager, p.id, "mistake");
    expect(v).toMatchObject({ voidNote: "mistake" });
    expect(await fails(voidPunch(manager, p.id, "again"))).toBe("punch_voided");
    expect((await attendance(b1, yesterday, yesterday, sara))[0].days[0].workedMin).toBe(455);
    expect(await fails(addManualPunch(manager, { employeeId: sara, date: addDaysTo(localDate(Date.now()), 2), time: "08:00", note: "future" }))).toBe("hr_future_punch");
    const old = addDaysTo(today, -20);
    expect(await fails(addManualPunch(manager, { employeeId: sara, date: old, time: "08:00", note: "old" }))).toBe("hr_day_closed");
    expect(await fails(setRoster(manager, { employeeId: sara, date: old, kind: "off" }))).toBe("hr_day_closed");
    await setRoster(owner, { employeeId: sara, date: old, kind: "off" });
  });

  it("other roles have no access; moving branch and importing files are the owner's", async () => {
    expect(() => hrScope(waiter)).toThrow();
    expect(() => hrScope({ ...manager, branchId: null })).toThrow();
    expect(await fails(createEmployee(waiter, { name: "x", branchId: b1, jobTitle: null, phone: null }))).toBe("role_not_allowed");
    expect(await fails(updateEmployee(manager, sara, { branchId: b2 }))).toBe("role_not_allowed");
    expect(await fails(importPunches(manager, { deviceId, text: "1\t2026-11-01 08:00:00" }))).toBe("role_not_allowed");
    const text = `1\t${yesterday} 08:25:00\t0\n1\t${addDaysTo(today, -3)} 08:00:00\t0\njunk`;
    expect(await importPunches(owner, { deviceId, text })).toEqual({ lines: 3, read: 2, added: 1 });
  });
});
