/**
 * Attendance arithmetic (pure, client + server safe, covered by tests/attendance-math.test.ts).
 * Times are epoch milliseconds; Amman is UTC+3 all year (no daylight saving since 2022).
 */
export const AMMAN_OFFSET_MS = 3 * 3600_000;
const MIN = 60_000;
const DAY = 86_400_000;

/** Arriving or leaving within this many minutes of the shift time counts as on time. */
export const GRACE_MIN = 10;
/** Two punches closer than this are one person pressing twice. */
const DOUBLE_PRESS_MS = 2 * MIN;
/** Unscheduled punches before 04:00 belong to the previous day (same as the sales day). */
const DAY_START_MS = 4 * 3600_000;
/** Without a schedule, someone whose last punch is older than this forgot to punch out. */
const MAX_OPEN_MS = 14 * 3600_000;
/** How far outside a shift a punch may be and still belong to it. */
const NEAR_SHIFT_MS = 4 * 3600_000;

export type RosterEntry = { date: string; kind: "shift" | "off" | "annual" | "sick" | "unpaid"; startMin: number | null; endMin: number | null };
/** An approved departure on the day of a shift. Minutes from midnight; to <= from ends the next day. */
export type Departure = { date: string; fromMin: number; toMin: number };
export type DayStatus =
  | "none" // nothing scheduled, nothing punched
  | "upcoming"
  | "notArrived" // shift started, no punch yet
  | "working"
  | "out" // punched out (or on a break) before the shift ended
  | "done"
  | "missing" // a punch is missing
  | "absent"
  | "off"
  | "leave";

export type DayResult = {
  date: string;
  status: DayStatus;
  kind: RosterEntry["kind"] | null;
  start: number | null;
  end: number | null;
  in: number | null;
  out: number | null;
  punches: number;
  workedMin: number;
  scheduledMin: number;
  lateMin: number;
  earlyMin: number;
  overtimeMin: number;
  /** Approved departures of the day, and how much of the shift they cover. */
  departures: { fromMin: number; toMin: number }[];
  departureMin: number;
};

export const localMidnight = (date: string) => Date.parse(`${date}T00:00:00Z`) - AMMAN_OFFSET_MS;
export const localDate = (ms: number) => new Date(ms + AMMAN_OFFSET_MS).toISOString().slice(0, 10);
export const addDaysTo = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export function shiftWindow(r: RosterEntry): { start: number; end: number } | null {
  if (r.kind !== "shift" || r.startMin === null || r.endMin === null) return null;
  const base = localMidnight(r.date);
  const end = r.endMin > r.startMin ? r.endMin : r.endMin + 1440;
  return { start: base + r.startMin * MIN, end: base + end * MIN };
}

/**
 * What an approved departure excuses: the shift starts after one that covers its start, ends before
 * one that covers its end; `minutes` is all the shift time covered. On a shift that runs past
 * midnight, a departure "at 00:30" of that shift's day is the one after midnight.
 */
function excused(w: { start: number; end: number }, date: string, departures: { fromMin: number; toMin: number }[]) {
  const base = localMidnight(date);
  const grace = GRACE_MIN * MIN;
  const parts = departures
    .map((d) => {
      const from = base + d.fromMin * MIN;
      const to = base + (d.toMin > d.fromMin ? d.toMin : d.toMin + 1440) * MIN;
      return to <= w.start && from + DAY < w.end ? [from + DAY, to + DAY] : [from, to];
    })
    .map(([from, to]) => [Math.max(from, w.start), Math.min(to, w.end)])
    .filter(([from, to]) => to > from)
    .sort((a, b) => a[0] - b[0]);
  let { start, end } = w;
  let covered = 0;
  let upTo = w.start;
  for (const [from, to] of parts) {
    if (to > upTo) covered += to - Math.max(from, upTo);
    upTo = Math.max(upTo, to);
    if (from <= start + grace) start = Math.max(start, to);
  }
  for (const [from, to] of [...parts].reverse()) if (to >= end - grace) end = Math.min(end, from);
  return { start, end, minutes: Math.round(covered / MIN), all: covered >= w.end - w.start - grace };
}

/**
 * Which day a punch belongs to: the nearest scheduled shift within 4 hours, otherwise the calendar
 * day with a 04:00 boundary. This keeps a 03:50 bakery start and a 01:30 closing on the right day.
 */
function punchDay(at: number, windows: Map<string, { start: number; end: number }>): string {
  const today = localDate(at);
  let best: { date: string; dist: number } | null = null;
  for (const date of [addDaysTo(today, -1), today, addDaysTo(today, 1)]) {
    const w = windows.get(date);
    if (!w) continue;
    const dist = at < w.start ? w.start - at : at > w.end ? at - w.end : 0;
    if (dist <= NEAR_SHIFT_MS && (best === null || dist < best.dist)) best = { date, dist };
  }
  return best?.date ?? localDate(at - DAY_START_MS);
}

/** One result per date in [from, to]. Pass roster and punches with a day of margin on both sides. */
export function attendanceDays(from: string, to: string, roster: RosterEntry[], punches: number[], now: number, departures: Departure[] = []): DayResult[] {
  const windows = new Map<string, { start: number; end: number }>();
  for (const r of roster) {
    const w = shiftWindow(r);
    if (w) windows.set(r.date, w);
  }
  const byDay = new Map<string, number[]>();
  const lastPress = new Map<string, number>();
  for (const at of [...punches].sort((a, b) => a - b)) {
    const day = punchDay(at, windows);
    const prev = lastPress.get(day);
    lastPress.set(day, at);
    // Pressing again and again within two minutes is one punch.
    if (prev !== undefined && at - prev < DOUBLE_PRESS_MS) continue;
    const list = byDay.get(day);
    if (list) list.push(at);
    else byDay.set(day, [at]);
  }
  const byDate = new Map(roster.map((r) => [r.date, r]));
  const out: DayResult[] = [];
  for (let d = from; d <= to; d = addDaysTo(d, 1)) {
    const mine = departures.filter((x) => x.date === d).map(({ fromMin, toMin }) => ({ fromMin, toMin }));
    out.push(dayResult(d, byDate.get(d) ?? null, byDay.get(d) ?? [], now, mine));
  }
  return out;
}

function dayResult(date: string, entry: RosterEntry | null, p: number[], now: number, departures: { fromMin: number; toMin: number }[]): DayResult {
  const w = entry ? shiftWindow(entry) : null;
  // The hours the person owes: the shift without the departures at its start and end.
  const ex = w ? excused(w, date, departures) : null;
  const due = ex && !ex.all ? ex : w;
  const first = p.length ? p[0] : null;
  const last = p.length ? p[p.length - 1] : null;
  const open = p.length % 2 === 1;
  const working = open && last !== null && now >= last && (w ? now < w.end + NEAR_SHIFT_MS : now - last < MAX_OPEN_MS);

  let worked = 0;
  for (let i = 0; i + 1 < p.length; i += 2) worked += p[i + 1] - p[i];
  if (working && last !== null) worked += now - last;
  const workedMin = Math.round(worked / MIN);
  const scheduledMin = w ? Math.round((w.end - w.start) / MIN) : 0;

  // One punch nearer the end of the shift is the way out: the arrival is what's missing, not late.
  const onlyOut = !!due && !working && p.length === 1 && first !== null && Math.abs(first - due.end) < Math.abs(first - due.start);
  const late = due && !ex?.all && first !== null && !onlyOut ? Math.floor((first - due.start) / MIN) : 0;
  const early = due && !ex?.all && !open && last !== null && now > due.end ? Math.floor((due.end - last) / MIN) : 0;
  const over = w && !open && p.length ? workedMin - scheduledMin : 0;

  let status: DayStatus;
  if (last !== null) {
    if (working) status = "working";
    else if (open) status = "missing";
    else status = due && now < due.end && last < due.end - GRACE_MIN * MIN ? "out" : "done";
  } else if (entry?.kind === "off") status = "off";
  else if (entry && entry.kind !== "shift") status = "leave";
  else if (!due) status = "none";
  else if (ex?.all) status = "leave";
  else if (now <= due.start + GRACE_MIN * MIN) status = "upcoming";
  else status = now <= due.end ? "notArrived" : "absent";

  return {
    date,
    status,
    kind: entry?.kind ?? null,
    start: w?.start ?? null,
    end: w?.end ?? null,
    in: onlyOut ? null : first,
    out: onlyOut || !open ? last : null,
    punches: p.length,
    workedMin,
    scheduledMin,
    lateMin: late > GRACE_MIN ? late : 0,
    earlyMin: early > GRACE_MIN ? early : 0,
    overtimeMin: over > GRACE_MIN ? over : 0,
    departures,
    departureMin: ex?.minutes ?? 0,
  };
}

export type Totals = { scheduled: number; present: number; absent: number; leave: number; off: number; lateDays: number; lateMin: number; earlyMin: number; workedMin: number; scheduledMin: number; overtimeMin: number; missing: number; departures: number; departureMin: number };

/** Totals for a report. A shift nobody punched yet counts only once it is over (as an absence). */
export function totalsOf(days: DayResult[]): Totals {
  const t: Totals = { scheduled: 0, present: 0, absent: 0, leave: 0, off: 0, lateDays: 0, lateMin: 0, earlyMin: 0, workedMin: 0, scheduledMin: 0, overtimeMin: 0, missing: 0, departures: 0, departureMin: 0 };
  for (const d of days) {
    if (d.punches) t.present++;
    if (d.status === "absent") t.absent++;
    if (d.status === "leave") t.leave++;
    if (d.status === "off") t.off++;
    if (d.status === "missing") t.missing++;
    if (d.kind === "shift" && d.status !== "upcoming" && d.status !== "notArrived") {
      t.scheduled++;
      t.scheduledMin += d.scheduledMin;
    }
    if (d.lateMin) t.lateDays++;
    t.lateMin += d.lateMin;
    t.earlyMin += d.earlyMin;
    t.workedMin += d.workedMin;
    t.overtimeMin += d.overtimeMin;
    if (d.departureMin) t.departures++;
    t.departureMin += d.departureMin;
  }
  return t;
}

/** 485 -> "8:05" */
export const hm = (min: number) => `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, "0")}`;
/** Minutes from midnight -> "08:05" */
export const clock = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
/** Epoch ms -> "08:05" Amman time. */
export const clockAt = (ms: number) => new Date(ms + AMMAN_OFFSET_MS).toISOString().slice(11, 16);
