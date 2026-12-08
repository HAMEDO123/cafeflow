export const TIME_ZONE = "Asia/Amman";
/** Orders placed before this hour (Amman time) belong to the previous business day. */
export const BUSINESS_DAY_START_HOUR = 4;

const dateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** "YYYY-MM-DD" business date in Amman for the given instant. */
export function businessDate(at: Date = new Date()): string {
  const shifted = new Date(at.getTime() - BUSINESS_DAY_START_HOUR * 3600_000);
  return dateFmt.format(shifted);
}

/** "YYYY-MM-DD" + n days (calendar arithmetic, no time zone involved). */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Today's calendar date in Amman (for expiry dates, which are calendar days, not business days). */
export function ammanDate(at: Date = new Date()): string {
  return dateFmt.format(at);
}
