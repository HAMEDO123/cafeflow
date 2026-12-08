"use client";

import { useLocale } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";

export type MoneyProps = {
  /** Amount in fils (1 JOD = 1000). */
  fils: number;
  /** Prefix "من" / "From" (products with sizes). */
  from?: boolean;
  decimals?: 2 | 3;
  className?: string;
};

/** Formats fils as "3.50 د.أ" (ar) or "JD 3.50" (en). Uses tabular digits; direction stays LTR-safe. */
export function Money({ fils, from, decimals = 2, className }: MoneyProps) {
  const { locale } = useLocale();
  const text = formatMoney(fils, locale, decimals);
  return (
    <span className={cn("tabular whitespace-nowrap", className)}>
      {from && <>{locale === "ar" ? "من " : "From "}</>}
      <bdi>{text}</bdi>
    </span>
  );
}
