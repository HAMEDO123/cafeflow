/**
 * Product offers (percent off), shared by the server (pricing), the guest menu and the POS so all three
 * agree on a price. An offer can be limited to branches, dates (from / to), days of the week and hours;
 * every limit left empty means "always". Times are Amman time.
 */

export type OfferRule = {
  id: number;
  productId: number;
  /** 1-90 */
  percent: number;
  /** Empty = every branch. */
  branchIds: number[];
  /** YYYY-MM-DD, inclusive; null = no limit. */
  startsOn: string | null;
  endsOn: string | null;
  /** 0 = Sunday ... 6 = Saturday; empty = every day. */
  days: number[];
  /** Minutes after midnight; both null = all day. to < from runs past midnight. */
  fromMinute: number | null;
  toMinute: number | null;
  active: boolean;
};

export type AmmanNow = { date: string; dow: number; minute: number };

const TZ = "Asia/Amman";
const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** The date, weekday and minute of the day in Amman. */
export function ammanNow(d: Date = new Date()): AmmanNow {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, dow: DOW[parts.weekday] ?? 0, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** Whether one offer is on for this branch right now. */
export function offerIsOn(o: OfferRule, branchId: number | null, now: AmmanNow): boolean {
  if (!o.active) return false;
  if (branchId !== null && o.branchIds.length > 0 && !o.branchIds.includes(branchId)) return false;
  if (o.startsOn && now.date < o.startsOn) return false;
  if (o.endsOn && now.date > o.endsOn) return false;
  if (o.days.length > 0 && !o.days.includes(now.dow)) return false;
  if (o.fromMinute !== null && o.toMinute !== null) {
    const { fromMinute: a, toMinute: b } = o;
    const inside = a <= b ? now.minute >= a && now.minute < b : now.minute >= a || now.minute < b;
    if (!inside) return false;
  }
  return true;
}

/** The biggest percent off that is on now for a product (0 when none). */
export function offerPercent(offers: readonly OfferRule[] | undefined, branchId: number | null, now: AmmanNow = ammanNow()): number {
  let best = 0;
  for (const o of offers ?? []) if (o.percent > best && offerIsOn(o, branchId, now)) best = o.percent;
  return best;
}

/** A price after a percent off, in whole fils. */
export function withOffer(price: number, percent: number): number {
  if (!percent) return price;
  return Math.round((price * (100 - percent)) / 100);
}
