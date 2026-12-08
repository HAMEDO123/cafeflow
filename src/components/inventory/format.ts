import type { Translator } from "@/i18n/define";
import { formatMoney } from "@/lib/money";

/** Display helpers for inventory (client + server safe). Quantities are base units (g | ml | pcs). */

export type Unit = "g" | "ml" | "pcs";
type T = Translator<"u_g" | "u_kg" | "u_ml" | "u_l" | "u_pcs">;

const trim = (n: number, max = 2) => {
  const s = n.toFixed(max);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
};

/** 1250 g -> "1.25 كغ", 200 ml -> "200 مل", 0.0833 pcs -> "0.08 حبة". */
export function fmtQty(qty: number, unit: Unit, t: T, opts: { big?: boolean } = {}): string {
  const big = opts.big ?? true;
  const sign = qty < 0 ? "-" : "";
  const a = Math.abs(qty);
  if (unit === "g") return big && a >= 1000 ? `${sign}${trim(a / 1000)} ${t("u_kg")}` : `${sign}${trim(a, 1)} ${t("u_g")}`;
  if (unit === "ml") return big && a >= 1000 ? `${sign}${trim(a / 1000)} ${t("u_l")}` : `${sign}${trim(a, 1)} ${t("u_ml")}`;
  return `${sign}${trim(a)} ${t("u_pcs")}`;
}

/** The display unit for a quantity of this size (kg/L for big numbers). */
export const bigUnitLabel = (unit: Unit, t: T) => (unit === "g" ? t("u_kg") : unit === "ml" ? t("u_l") : t("u_pcs"));
export const baseUnitLabel = (unit: Unit, t: T) => (unit === "g" ? t("u_g") : unit === "ml" ? t("u_ml") : t("u_pcs"));

/** Money with 3 decimals (inventory costs are small). */
export const money3 = (fils: number, locale: "ar" | "en") => formatMoney(Math.round(fils), locale, 3);

/** Cost per kg / L / piece from milli-fils per base unit: "18.000 د.أ / كغ". */
export function unitCostLabel(costMf: number, unit: Unit, t: T, locale: "ar" | "en"): string {
  const per = unit === "pcs" ? costMf / 1000 : costMf; // mf per g * 1000 g / 1000 = fils per kg
  return `${money3(per, locale)} / ${bigUnitLabel(unit, t)}`;
}

/** Whole days between two YYYY-MM-DD dates. */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** Today in Amman as YYYY-MM-DD (the calendar day expiries use). */
export const ammanToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Amman", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

export function timeAgo(iso: string, t: Translator<"justNow" | "minutesAgo" | "hoursAgo" | "yesterday">, locale: "ar" | "en"): string {
  const ms = Date.now() - Date.parse(iso);
  if (ms < 60_000) return t("justNow");
  if (ms < 3_600_000) return t("minutesAgo", { n: Math.floor(ms / 60_000) });
  if (ms < 12 * 3_600_000) return t("hoursAgo", { n: Math.floor(ms / 3_600_000) });
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-JO-u-nu-latn" : "en-GB", { timeZone: "Asia/Amman", weekday: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

export const clock = (iso: string, locale: "ar" | "en") =>
  new Intl.DateTimeFormat(locale === "ar" ? "ar-JO-u-nu-latn" : "en-GB", { timeZone: "Asia/Amman", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

export const shortDate = (day: string, locale: "ar" | "en") =>
  new Intl.DateTimeFormat(locale === "ar" ? "ar-JO-u-nu-latn" : "en-GB", { timeZone: "UTC", day: "numeric", month: "numeric" }).format(new Date(`${day}T00:00:00Z`));

export const weekday = (day: string, locale: "ar" | "en") =>
  new Intl.DateTimeFormat(locale === "ar" ? "ar-JO" : "en-GB", { timeZone: "UTC", weekday: "short" }).format(new Date(`${day}T00:00:00Z`));

/** Dot colour per stock category (recipe lines). */
export const CATEGORY_DOT: Record<string, string> = {
  coffee: "#8b5a2b",
  dairy: "#e8e8e8",
  syrup: "#d9b38c",
  tea: "#7fae6a",
  chocolate: "#5a3a22",
  produce: "#4caf6e",
  cheese: "#f2d06b",
  meat: "#c7655a",
  bakery: "#e0a25a",
  dry: "#bfa98a",
  drinks: "#6fb6e0",
  packaging: "#9a9a9a",
  other: "#7a7a7a",
};

/** "YYYY-MM-DD" + n days. */
export function addDaysIso(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
