import "server-only";
import { cookies } from "next/headers";
import { DEFAULT_LOCALE, dirOf, isLocale, LOCALE_COOKIE, type Dir, type Locale } from "./config";
import { translator, type Dictionary, type Translator } from "./define";

/** Locale from the `lang` cookie (server components, route handlers, actions). */
export async function getLocale(): Promise<Locale> {
  const value = (await cookies()).get(LOCALE_COOKIE)?.value;
  return isLocale(value) ? value : DEFAULT_LOCALE;
}

export async function getLocaleInfo(): Promise<{ locale: Locale; dir: Dir }> {
  const locale = await getLocale();
  return { locale, dir: dirOf(locale) };
}

/** const t = await getT(menuDict); t("addToCart") */
export async function getT<K extends string>(dict: Dictionary<K>): Promise<Translator<K>> {
  return translator(dict, await getLocale());
}
