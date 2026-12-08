import { describe, expect, it } from "vitest";
import { attendanceDays, totalsOf, type RosterEntry } from "@/lib/attendance-math";

const at = (s: string) => Date.parse(`${s}:00+03:00`);
const shift = (date: string, start: number, end: number): RosterEntry => ({ date, kind: "shift", startMin: start * 60, endMin: end * 60 });
const D = "2026-11-20";
const NEXT = "2026-11-21";
const LATER = at("2026-11-25T12:00");
const day = (roster: RosterEntry[], punches: string[], now = LATER, date = D) => attendanceDays(date, date, roster, punches.map(at), now)[0];

describe("attendance", () => {
  it("on time, full shift", () => {
    expect(day([shift(D, 8, 16)], [`${D}T07:55`, `${D}T16:03`])).toMatchObject({ status: "done", lateMin: 0, earlyMin: 0, workedMin: 488, scheduledMin: 480, overtimeMin: 0 });
  });
  it("grace of 10 minutes, then the whole lateness counts", () => {
    expect(day([shift(D, 8, 16)], [`${D}T08:10`, `${D}T16:00`]).lateMin).toBe(0);
    expect(day([shift(D, 8, 16)], [`${D}T08:25`, `${D}T16:00`]).lateMin).toBe(25);
  });
  it("early leave and overtime", () => {
    expect(day([shift(D, 8, 16)], [`${D}T08:00`, `${D}T15:00`]).earlyMin).toBe(60);
    expect(day([shift(D, 8, 16)], [`${D}T08:00`, `${D}T17:30`]).overtimeMin).toBe(90);
  });
  it("breaks are not counted as work", () => {
    expect(day([shift(D, 8, 16)], [`${D}T08:00`, `${D}T12:00`, `${D}T13:00`, `${D}T16:00`])).toMatchObject({ status: "done", workedMin: 420 });
  });
  it("pressing twice counts once", () => {
    expect(day([shift(D, 8, 16)], [`${D}T08:00`, `${D}T08:01`, `${D}T16:00`])).toMatchObject({ status: "done", punches: 2, workedMin: 480 });
  });
  it("a shift that ends after midnight stays on its day, with another shift the next morning", () => {
    const roster = [shift(D, 16, 1), shift(NEXT, 9, 17)];
    const p = [`${D}T16:00`, `${NEXT}T01:20`, `${NEXT}T08:58`, `${NEXT}T17:00`];
    expect(day(roster, p)).toMatchObject({ status: "done", workedMin: 560, overtimeMin: 20 });
    expect(day(roster, p, LATER, NEXT)).toMatchObject({ status: "done", workedMin: 482, lateMin: 0 });
  });
  it("a bakery shift starting at 04:00 keeps its 03:50 punch", () => {
    expect(day([shift(D, 4, 12)], [`${D}T03:50`, `${D}T12:00`])).toMatchObject({ status: "done", lateMin: 0 });
  });
  it("without a schedule, punches after midnight belong to the evening before", () => {
    expect(day([], [`${D}T18:00`, `${NEXT}T01:00`])).toMatchObject({ status: "done", workedMin: 420, lateMin: 0 });
  });
  it("missing punch: no early leave, no overtime, only complete pairs counted", () => {
    expect(day([shift(D, 8, 16)], [`${D}T08:00`])).toMatchObject({ status: "missing", workedMin: 0, earlyMin: 0, overtimeMin: 0 });
  });
  it("live statuses through the day", () => {
    const s = (now: string, p: string[] = []) => day([shift(D, 8, 16)], p, at(`${D}T${now}`)).status;
    expect(s("07:00")).toBe("upcoming");
    expect(s("08:05")).toBe("upcoming");
    expect(s("08:30")).toBe("notArrived");
    expect(s("16:30")).toBe("absent");
    expect(s("12:00", [`${D}T08:00`])).toBe("working");
    expect(s("12:30", [`${D}T08:00`, `${D}T12:00`])).toBe("out");
    expect(day([shift(D, 8, 16)], [`${D}T08:00`], at(`${D}T12:00`)).workedMin).toBe(240);
  });
  it("a shift still waiting for its first punch is not counted yet", () => {
    const wait = attendanceDays(D, D, [shift(D, 8, 16)], [], at(`${D}T09:00`));
    expect(totalsOf(wait)).toMatchObject({ scheduled: 0, absent: 0 });
  });
  it("leave and off days are not absences; future days are not counted", () => {
    const roster: RosterEntry[] = [
      { date: "2026-11-18", kind: "annual", startMin: null, endMin: null },
      { date: "2026-11-19", kind: "off", startMin: null, endMin: null },
      shift(D, 8, 16),
      shift(NEXT, 8, 16),
      shift("2026-11-22", 8, 16),
    ];
    const days = attendanceDays("2026-11-18", "2026-11-22", roster, [at(`${NEXT}T08:30`), at(`${NEXT}T16:00`)], at("2026-11-21T20:00"));
    expect(totalsOf(days)).toMatchObject({ scheduled: 2, present: 1, absent: 1, leave: 1, off: 1, lateDays: 1, lateMin: 30, workedMin: 450 });
  });
});

describe("approved departures", () => {
  const dep = (fromH: number, toH: number, date = D) => ({ date, fromMin: fromH * 60, toMin: toH * 60 });
  const withDep = (roster: RosterEntry[], punches: string[], deps: ReturnType<typeof dep>[], now = LATER) => attendanceDays(D, D, roster, punches.map(at), now, deps)[0];
  const S = [shift(D, 8, 16)];

  it("late start and early finish are excused, beyond them they count", () => {
    expect(withDep(S, [`${D}T10:05`, `${D}T16:00`], [dep(8, 10)])).toMatchObject({ lateMin: 0, departureMin: 120, status: "done" });
    expect(withDep(S, [`${D}T10:30`, `${D}T16:00`], [dep(8, 10)]).lateMin).toBe(30);
    expect(withDep(S, [`${D}T08:00`, `${D}T14:00`], [dep(14, 16)])).toMatchObject({ earlyMin: 0, departureMin: 120 });
    expect(withDep(S, [`${D}T08:00`, `${D}T13:00`], [dep(14, 16)]).earlyMin).toBe(60);
  });
  it("in the middle: no effect on arriving or leaving", () => {
    expect(withDep(S, [`${D}T08:30`, `${D}T16:00`], [dep(11, 12)])).toMatchObject({ lateMin: 30, earlyMin: 0, departureMin: 60 });
  });
  it("while it runs the person is not late, absent or out", () => {
    expect(withDep(S, [], [dep(8, 10)], at(`${D}T09:00`)).status).toBe("upcoming");
    expect(withDep(S, [], [dep(8, 10)], at(`${D}T10:20`)).status).toBe("notArrived");
    expect(withDep(S, [`${D}T08:00`, `${D}T14:00`], [dep(14, 16)], at(`${D}T14:30`)).status).toBe("done");
    expect(withDep(S, [], [dep(8, 10)])).toMatchObject({ status: "absent" });
  });
  it("the whole shift (also in two parts) is a leave, not an absence", () => {
    expect(withDep(S, [], [dep(7, 17)])).toMatchObject({ status: "leave", departureMin: 480 });
    expect(withDep(S, [], [dep(8, 12), dep(12, 16)])).toMatchObject({ status: "leave", departureMin: 480 });
    expect(withDep(S, [`${D}T12:00`, `${D}T13:00`], [dep(7, 17)])).toMatchObject({ lateMin: 0, earlyMin: 0 });
  });
  it("shifts past midnight, and departures that miss the shift", () => {
    const night = [shift(D, 18, 2)];
    expect(withDep(night, [`${D}T18:00`, `${NEXT}T00:30`], [dep(0.5, 2)])).toMatchObject({ earlyMin: 0, departureMin: 90 });
    expect(withDep(night, [`${D}T18:00`, `${D}T23:00`], [dep(23, 2)])).toMatchObject({ earlyMin: 0, departureMin: 180 });
    expect(withDep(S, [`${D}T08:40`, `${D}T16:00`], [dep(6, 7)])).toMatchObject({ lateMin: 40, departureMin: 0 });
    expect(withDep([], [], [dep(8, 10)])).toMatchObject({ status: "none", departureMin: 0 });
  });
});
