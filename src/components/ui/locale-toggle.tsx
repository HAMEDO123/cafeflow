"use client";

import { commonDict } from "@/i18n/dictionaries/common";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";

/** "ENGLISH" / "العربية" text button, as on CafeFlow's page. */
export function LocaleToggle({ className }: { className?: string }) {
  const { toggleLocale, locale } = useLocale();
  const t = useT(commonDict);
  return (
    <button
      type="button"
      onClick={toggleLocale}
      lang={locale === "ar" ? "en" : "ar"}
      className={cn("min-h-9 border-b border-line-strong px-0.5 py-1.5 text-xs font-bold tracking-[.12em] text-ink-2 uppercase hover:text-ink", className)}
    >
      {t("language")}
    </button>
  );
}
