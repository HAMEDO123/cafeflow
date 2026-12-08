export type Locale = "ar" | "en";
export type Dir = "rtl" | "ltr";

export const LOCALES: Locale[] = ["ar", "en"];
export const DEFAULT_LOCALE: Locale = "ar";
/** Cookie holding the chosen language (read on the server, so the first paint is right). */
export const LOCALE_COOKIE = "lang";

export const dirOf = (locale: Locale): Dir => (locale === "ar" ? "rtl" : "ltr");
export const isLocale = (value: unknown): value is Locale => value === "ar" || value === "en";

/** Pick the right field of a bilingual record: pick(product, "name", locale) -> nameAr / nameEn. */
export function pick<T extends Record<string, unknown>, F extends string>(
  record: T & Record<`${F}Ar` | `${F}En`, unknown>,
  field: F,
  locale: Locale,
): string {
  const value = record[`${field}${locale === "ar" ? "Ar" : "En"}` as keyof T];
  const fallback = record[`${field}${locale === "ar" ? "En" : "Ar"}` as keyof T];
  return String(value || fallback || "");
}
