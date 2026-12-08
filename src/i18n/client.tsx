"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { dirOf, LOCALE_COOKIE, type Dir, type Locale } from "./config";
import { translator, type Dictionary, type Translator } from "./define";

type LocaleContextValue = {
  locale: Locale;
  dir: Dir;
  /** Switches language: updates <html lang/dir> at once, saves the cookie, refreshes server components. */
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
};

const LocaleContext = createContext<LocaleContextValue | null>(null);

export function LocaleProvider({ initialLocale, children }: { initialLocale: Locale; children: ReactNode }) {
  const router = useRouter();
  const [locale, setState] = useState<Locale>(initialLocale);

  const setLocale = useCallback(
    (next: Locale) => {
      setState(next);
      document.documentElement.lang = next;
      document.documentElement.dir = dirOf(next);
      document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
      router.refresh();
    },
    [router],
  );

  const value = useMemo<LocaleContextValue>(
    () => ({ locale, dir: dirOf(locale), setLocale, toggleLocale: () => setLocale(locale === "ar" ? "en" : "ar") }),
    [locale, setLocale],
  );
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  const ctx = useContext(LocaleContext);
  if (!ctx) throw new Error("useLocale must be used inside <LocaleProvider>");
  return ctx;
}

/** const t = useT(posDict); t("pay") */
export function useT<K extends string>(dict: Dictionary<K>): Translator<K> {
  const { locale } = useLocale();
  return useMemo(() => translator(dict, locale), [dict, locale]);
}
