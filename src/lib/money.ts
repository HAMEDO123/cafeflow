/**
 * Money helpers, safe for client and server. All amounts are integer fils (1 JOD = 1000 fils).
 * Display format follows CafeFlow's site: two decimals, "3.50 د.أ" in Arabic and "JD 3.50" in English.
 */
export type Locale = "ar" | "en";

export const FILS_PER_JOD = 1000;

/** 3500 -> "3.50" (or "3.500" with decimals = 3). Rounds half up to the shown precision. */
export function formatAmount(fils: number, decimals: 2 | 3 = 2): string {
  const negative = fils < 0;
  const abs = Math.abs(Math.round(fils));
  const value = decimals === 3 ? abs / FILS_PER_JOD : Math.round(abs / 10) / 100;
  const text = value.toFixed(decimals);
  return negative ? `-${text}` : text;
}

/** 3500 -> "3.50 د.أ" (ar) or "JD 3.50" (en). */
export function formatMoney(fils: number, locale: Locale = "ar", decimals: 2 | 3 = 2): string {
  const amount = formatAmount(fils, decimals);
  return locale === "ar" ? `${amount} د.أ` : `JD ${amount}`;
}

/** "١٢٫٥" -> "12.5" (Arabic keyboards). */
export function latinDigits(text: string): string {
  return text
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066b/g, ".");
}

/** "3.5" / "3.50" / "3,50" -> 3500. Returns null when the text is not a valid amount. */
export function parseAmount(text: string): number | null {
  const cleaned = latinDigits(text).replace(/[^\d.,-]/g, "").replace(",", ".");
  if (!/^-?\d*(\.\d{0,3})?$/.test(cleaned) || !/\d/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * FILS_PER_JOD);
}

/** Tax contained in a tax-inclusive total: round(total * rate / (100 + rate)). */
export function extractTax(total: number, ratePercent = 8): number {
  return Math.round((total * ratePercent) / (100 + ratePercent));
}
