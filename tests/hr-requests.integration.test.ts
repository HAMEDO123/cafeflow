/**
 * Leave and departure requests: sending, who decides, what an approval does (cafeflow_test).
 */
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import { branches, hrEmployees, hrRequests, hrRoster, staff } from "@/db/schema";
import { addDaysTo, localMidnight } from "@/lib/attendance-math";
import type { Actor } from "@/server/actor";
import { subscribe, type StampedEvent } from "@/server/bus";
import { addManualPunch, attendance, createEmployee, createShift, listRoster, setRoster, updateEmployee } from "@/server/hr";
import { cancelRequest, createRequest, decideRequest, listRequests, markSeen, myRequests, pendingRequests, revokeRequest } from "@/server/hr-requests";
import { businessDate } from "@/server/time";

const run = Date.now().toString(36);
const today = businessDate();
const day = (n: number) => addDaysTo(today, n);
const fails = async (p: Promise<unknown>) => ((await p.then(() => ({ code: "no error" }), (e) => e)) as { code?: string }).code;
let owner: Actor, manager: Actor, other: Actor, waiter: Actor, cashier: Actor, boss: Actor;
let b1: number, b2: number, shiftId: number, sara: number;

const account = async (name: string, role: "waiter" | "cashier" | "manager", branchId: number): Promise<Actor> => {
  const [s] = await db.insert(staff).values({ name: `${name} ${run}`, role, branchId }).returning();
  return { staffId: s.id, role, branchId };
};
const leave = (kind: "annual" | "sick" | "unpaid", from: number, to = from, note: string | null = null) => ({ kind, fromDate: day(from), toDate: day(to), note });
const departure = (n: number, from: number, to: number) => ({ kind: "departure" as const, fromDate: day(n), toDate: day(n), fromMin: from * 60, toMin: to * 60 });
const roster = async (employeeId: number, from: number, to = from) => (await listRoster(b1, day(from), day(to))).filter((r) => r.employeeId === employeeId).sort((a, b) => a.date.localeCompare(b.date));

beforeAll(async () => {
  const stores = await db.select().from(branches).where(eq(branches.kind, "store")).orderBy(branches.id).limit(2);
  [b1, b2] = stores.map((b) => b.id);
  const [o] = await db.select().from(staff).where(eq(staff.role, "owner")).limit(1);
  owner = { staffId: o.id, role: "owner", branchId: null };
  boss = await account("Boss", "manager", b1);
  manager = await account("Manager", "manager", b1);
  other = await account("Other", "manager", b2);
  waiter = await account("Sara", "waiter", b1);
  cashier = await account("Omar", "cashier", b1);
  shiftId = (await createShift(manager, { branchId: b1, name: `S ${run}`, startMin: 480, endMin: 960 })).id;
  sara = (await createEmployee(manager, { name: `Sara  ${run}`, branchId: b1, jobTitle: null, phone: null })).id;
});

describe("sending a request", () => {
  it("refuses bad dates, the past, and overlaps; links the person by name", async () => {
    expect(await fails(createRequest(waiter, leave("annual", -1)))).toBe("hr_request_past");
    expect(await fails(createRequest(waiter, leave("sick", -8)))).toBe("hr_request_past");
    expect(await fails(createRequest(waiter, leave("annual", 5, 4)))).toBe("hr_request_range");
    expect(await fails(createRequest(waiter, leave("annual", 1, 80)))).toBe("hr_request_range");
    expect(await fails(createRequest(waiter, { ...departure(1, 10, 12), toMin: null }))).toBe("hr_request_range");
    expect(await fails(createRequest(waiter, departure(1, 10, 10)))).toBe("hr_request_range");
    expect(await fails(createRequest(owner, leave("annual", 1)))).toBe("role_not_allowed");

    await createRequest(waiter, leave("annual", 30, 33, "wedding"));
    expect(await fails(createRequest(waiter, leave("unpaid", 33, 35)))).toBe("hr_request_overlap");
    expect(await fails(createRequest(waiter, departure(31, 10, 12)))).toBe("hr_request_overlap");
    await createRequest(waiter, departure(20, 10, 12));
    await createRequest(waiter, departure(20, 14, 15));
    expect(await fails(createRequest(waiter, departure(20, 11, 13)))).toBe("hr_request_overlap");
    // two taps at once
    const twice = await Promise.allSettled([createRequest(waiter, leave("unpaid", 50)), createRequest(waiter, leave("unpaid", 50))]);
    expect(twice.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await db.select().from(hrEmployees).where(eq(hrEmployees.id, sara)))[0].staffId).toBe(waiter.staffId);
  });

  it("only its sender can withdraw it, and only while it waits", async () => {
    const r = await createRequest(cashier, leave("annual", 10));
    expect(await fails(cancelRequest(waiter, r.id))).toBe("hr_request_decided");
    await cancelRequest(cashier, r.id);
    expect(await fails(cancelRequest(cashier, r.id))).toBe("hr_request_decided");
    expect(await fails(decideRequest(manager, r.id, { approve: true }))).toBe("hr_request_decided");
    expect((await myRequests(cashier)).map((x) => [x.id, x.status])).toEqual([[r.id, "cancelled"]]);
  });

  it("many waiting requests are refused", async () => {
    const spam = await account("Spam", "waiter", b1);
    for (let i = 0; i < 10; i++) await createRequest(spam, leave("annual", 100 + i * 2));
    expect(await fails(createRequest(spam, leave("annual", 200)))).toBe("hr_request_many");
  });
});

describe("deciding", () => {
  it("the branch's manager or the owner; not another branch, not staff", async () => {
    const r = await createRequest(waiter, leave("sick", 2));
    const seen = (await listRequests(manager, null)).find((x) => x.id === r.id);
    expect(seen).toMatchObject({ status: "pending", employeeId: sara, branchId: b1 });
    expect((await listRequests(other, b1)).some((x) => x.id === r.id)).toBe(false);
    expect(await fails(decideRequest(other, r.id, { approve: true }))).toBe("wrong_branch");
    expect(await fails(decideRequest(waiter, r.id, { approve: true }))).toBe("role_not_allowed");
    expect(await fails(listRequests(waiter, b1))).toBe("role_not_allowed");
    expect(await fails(decideRequest(manager, r.id, { approve: false }))).toBe("note_required");
    const events: StampedEvent[] = [];
    const stop = subscribe((e) => events.push(e));
    await decideRequest(manager, r.id, { approve: false, note: "busy day" });
    stop();
    expect(events).toContainEqual(expect.objectContaining({ type: "hr.request", staffId: waiter.staffId, status: "rejected", branchId: b1 }));
    expect(await fails(decideRequest(owner, r.id, { approve: true }))).toBe("hr_request_decided");
    expect(await roster(sara, 2)).toHaveLength(0);
    expect((await myRequests(waiter)).find((x) => x.id === r.id)).toMatchObject({ status: "rejected", reviewNote: "busy day", unseen: true });
    await markSeen(waiter);
    expect((await myRequests(waiter)).some((x) => x.unseen)).toBe(false);
  });

  it("a manager's own request goes to the owner", async () => {
    const before = await pendingRequests(owner);
    const managers = await pendingRequests(manager);
    const r = await createRequest(boss, leave("annual", 4));
    expect(await pendingRequests(owner)).toBe(before + 1);
    expect(await pendingRequests(manager)).toBe(managers);
    expect((await listRequests(manager, null)).some((x) => x.id === r.id)).toBe(false);
    expect(await fails(decideRequest(boss, r.id, { approve: true }))).toBe("hr_request_owner");
    expect(await fails(decideRequest(manager, r.id, { approve: true }))).toBe("hr_request_owner");
    expect(await fails(decideRequest(owner, r.id, { approve: true }))).toBe("hr_pick_employee");
    await decideRequest(owner, r.id, { approve: true, createEmployee: true });
    expect((await db.select().from(hrEmployees).where(eq(hrEmployees.staffId, boss.staffId)))[0]).toMatchObject({ branchId: b1, jobTitle: "manager" });
    expect(await pendingRequests(owner)).toBe(before);
  });

  it("an unlinked sign-in: the manager says who it is, once", async () => {
    const free = await createEmployee(manager, { name: `O. ${run}`, branchId: b1, jobTitle: null, phone: null });
    const away = await createEmployee(owner, { name: `Away ${run}`, branchId: b2, jobTitle: null, phone: null });
    const r = await createRequest(cashier, leave("annual", 12));
    expect(await fails(decideRequest(manager, r.id, { approve: true }))).toBe("hr_pick_employee");
    expect(await fails(decideRequest(manager, r.id, { approve: true, employeeId: away.id }))).toBe("hr_pick_employee");
    expect(await fails(decideRequest(manager, r.id, { approve: true, employeeId: sara }))).toBe("hr_pick_employee");
    await decideRequest(manager, r.id, { approve: true, employeeId: free.id });
    expect(await roster(free.id, 12)).toMatchObject([{ kind: "annual" }]);
    const again = await createRequest(cashier, leave("annual", 14));
    await decideRequest(manager, again.id, { approve: true });
    expect(await roster(free.id, 14)).toMatchObject([{ kind: "annual" }]);
  });

  it("linking by hand: one sign-in per employee, of the same branch", async () => {
    const e = await createEmployee(manager, { name: `Link ${run}`, branchId: b1, jobTitle: null, phone: null });
    expect(await fails(updateEmployee(manager, e.id, { staffId: waiter.staffId }))).toBe("staff_linked");
    expect(await fails(updateEmployee(manager, e.id, { staffId: other.staffId }))).toBe("invalid_input");
    expect(await fails(updateEmployee(manager, e.id, { staffId: owner.staffId }))).toBe("invalid_input");
    const acc = await account("Link2", "waiter", b1);
    expect((await updateEmployee(manager, e.id, { staffId: acc.staffId })).staffId).toBe(acc.staffId);
    expect((await updateEmployee(manager, e.id, { staffId: null })).staffId).toBeNull();
    // moving someone to another branch takes their waiting requests along
    await updateEmployee(manager, e.id, { staffId: acc.staffId });
    const r = await createRequest(acc, leave("annual", 9));
    await updateEmployee(owner, e.id, { branchId: b2 });
    expect((await db.select().from(hrRequests).where(eq(hrRequests.id, r.id)))[0].branchId).toBe(b2);
    expect(await fails(decideRequest(manager, r.id, { approve: true }))).toBe("wrong_branch");
    await decideRequest(other, r.id, { approve: true });
  });
});

describe("effect on the roster and the attendance", () => {
  it("leave replaces shifts, keeps days off; revoking puts everything back", async () => {
    await setRoster(manager, { employeeId: sara, date: day(30), kind: "shift", shiftId });
    await setRoster(manager, { employeeId: sara, date: day(31), kind: "off" });
    const r = (await listRequests(manager, null)).find((x) => x.fromDate === day(30) && x.employeeId === sara)!;
    expect(r).toMatchObject({ shifts: 1, note: "wedding" });
    await decideRequest(manager, r.id, { approve: true });
    expect((await roster(sara, 30, 33)).map((x) => x.kind)).toEqual(["annual", "off", "annual", "annual"]);
    // others see who is away
    await createRequest(cashier, leave("unpaid", 32));
    expect((await listRequests(manager, null)).find((x) => x.fromDate === day(32) && x.status === "pending")!.away).toContain(`Sara  ${run}`);
    // a day the manager changed since stays as they left it
    await setRoster(manager, { employeeId: sara, date: day(33), kind: "shift", shiftId });
    expect(await fails(revokeRequest(other, r.id, "no"))).toBe("wrong_branch");
    await revokeRequest(manager, r.id, "came back");
    expect((await roster(sara, 30, 33)).map((x) => [x.date, x.kind, x.startMin])).toEqual([
      [day(30), "shift", 480],
      [day(31), "off", null],
      [day(33), "shift", 480],
    ]);
    expect(await fails(revokeRequest(manager, r.id, "again"))).toBe("hr_request_decided");
    expect((await myRequests(waiter)).find((x) => x.id === r.id)).toMatchObject({ status: "rejected", reviewNote: "came back", unseen: true });
  });

  it("two deciders at once: one decision", async () => {
    const r = await createRequest(waiter, leave("unpaid", 40));
    const both = await Promise.allSettled([decideRequest(manager, r.id, { approve: true }), decideRequest(owner, r.id, { approve: false, note: "no" })]);
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });

  it("old days are closed to the manager, not the owner", async () => {
    const [r] = await db
      .insert(hrRequests)
      .values({ staffId: waiter.staffId, branchId: b1, kind: "sick", fromDate: day(-20), toDate: day(-20) })
      .returning();
    expect(await fails(decideRequest(manager, r.id, { approve: true }))).toBe("hr_day_closed");
    await decideRequest(owner, r.id, { approve: true });
    expect(await fails(revokeRequest(manager, r.id, "late"))).toBe("hr_day_closed");
    await revokeRequest(owner, r.id, "late");
  });

  it("an approved departure excuses that part of the shift", async () => {
    await setRoster(manager, { employeeId: sara, date: day(-2), kind: "shift", shiftId });
    const [r] = await db
      .insert(hrRequests)
      .values({ staffId: waiter.staffId, branchId: b1, kind: "departure", fromDate: day(-2), toDate: day(-2), fromMin: 14 * 60, toMin: 16 * 60 })
      .returning();
    await addManualPunch(manager, { employeeId: sara, date: day(-2), time: "08:00", note: "test" });
    await addManualPunch(manager, { employeeId: sara, date: day(-2), time: "14:02", note: "test" });
    const read = async () => (await attendance(b1, day(-2), day(-2), sara))[0];
    expect((await read()).days[0]).toMatchObject({ earlyMin: 118, departureMin: 0 });
    await decideRequest(manager, r.id, { approve: true });
    const after = await read();
    expect(after.days[0]).toMatchObject({ status: "done", earlyMin: 0, departureMin: 120, departures: [{ fromMin: 840, toMin: 960 }], end: localMidnight(day(-2)) + 16 * 3600_000 });
    expect(after.totals).toMatchObject({ departures: 1, departureMin: 120, absent: 0, earlyMin: 0 });
    await revokeRequest(manager, r.id, "mistake");
    expect((await read()).days[0]).toMatchObject({ earlyMin: 118, departureMin: 0 });
    expect(await db.select().from(hrRoster).where(and(eq(hrRoster.employeeId, sara), eq(hrRoster.date, day(-2))))).toMatchObject([{ kind: "shift" }]);
  });
});
