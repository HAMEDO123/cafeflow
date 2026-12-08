import type { Locale } from "./config";

/**
 * A dictionary has the same keys in Arabic and English (checked by TypeScript).
 *
 *   export const posDict = defineDictionary({
 *     ar: { pay: "دفع", items: "{count} أصناف" },
 *     en: { pay: "Pay", items: "{count} items" },
 *   });
 *   t("items", { count: 3 })
 */
export type Dictionary<K extends string = string> = { ar: Record<K, string>; en: Record<K, string> };
export type DictKey<D> = D extends Dictionary<infer K> ? K : never;
export type Vars = Record<string, string | number>;
export type Translator<K extends string> = (key: K, vars?: Vars) => string;

export function defineDictionary<K extends string>(dict: { ar: Record<K, string>; en: Record<NoInfer<K>, string> }): Dictionary<K> {
  return dict;
}

export function interpolate(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match));
}

export function translator<K extends string>(dict: Dictionary<K>, locale: Locale): Translator<K> {
  return (key, vars) => interpolate(dict[locale][key] ?? dict.ar[key] ?? key, vars);
}
