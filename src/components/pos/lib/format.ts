import type { Translator } from "@/i18n/define";

const TZ = "Asia/Amman";
const tag = (locale: "ar" | "en") => (locale === "ar" ? "ar-JO-u-nu-latn" : "en-GB");

export function clockText(d: Date, locale: "ar" | "en"): string {
  return new Intl.DateTimeFormat(tag(locale), { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(d);
}

/** "17/11/2026 22:18" (Amman time, Latin digits). Render it inside <bdi dir="ltr"> in RTL text. */
export function dateTimeText(d: Date | string): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(d));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("day")}/${get("month")}/${get("year")} ${get("hour")}:${get("minute")}`;
}

export function timeText(d: Date | string, locale: "ar" | "en"): string {
  return new Intl.DateTimeFormat(tag(locale), { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(new Date(d));
}

/** Business date (day starts 04:00 Amman) as YYYY-MM-DD, like src/server/time.ts. */
export function businessDateClient(at: Date = new Date()): string {
  const shifted = new Date(at.getTime() - 4 * 3600_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(shifted);
}

export function agoText(t: Translator<"justNow" | "minutesAgo" | "hoursAgo">, from: string | Date, now: number): string {
  const mins = Math.max(0, Math.floor((now - new Date(from).getTime()) / 60000));
  if (mins < 1) return t("justNow");
  if (mins < 60) return t("minutesAgo", { n: mins });
  return t("hoursAgo", { n: Math.floor(mins / 60) });
}
