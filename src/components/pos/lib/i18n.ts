"use client";

import { useCallback } from "react";
import { useLocale, useT } from "@/i18n/client";
import { pick } from "@/i18n/config";
import { errorMessage, errorsDict } from "@/i18n/dictionaries/errors";
import { posDict, type PosKey } from "@/i18n/dictionaries/pos";
import { formatAmount, formatMoney } from "@/lib/money";

// Isolate the signed number so the minus stays on its left in RTL text (LRI ... PDI).
const LRI = String.fromCharCode(0x2066);
const PDI = String.fromCharCode(0x2069);

/** "-2.75 د.أ" / "JD -2.75" that renders correctly inside Arabic text. */
export function negMoney(fils: number, locale: "ar" | "en"): string {
  const amount = formatAmount(Math.abs(fils));
  return locale === "ar" ? `${LRI}-${amount}${PDI} د.أ` : `JD -${amount}`;
}

/** POS translator + helpers: money text, bilingual field pick, error text (POS codes first). */
export function usePosText() {
  const t = useT(posDict);
  const te = useT(errorsDict);
  const { locale, dir } = useLocale();
  const money = useCallback((fils: number) => formatMoney(fils, locale), [locale]);
  const neg = useCallback((fils: number) => negMoney(fils, locale), [locale]);
  const name = useCallback((r: { nameAr: string; nameEn: string }) => pick(r, "name", locale), [locale]);
  const err = useCallback(
    (e: unknown) => {
      const code = (e as { code?: string } | null)?.code;
      const key = `err_${code}` as PosKey;
      if (code && key in posDict.ar) return t(key);
      return errorMessage(te, e);
    },
    [t, te],
  );
  /** Where the order goes: its table, its drive-thru number, or takeaway / dine in. */
  const place = useCallback(
    (o: { tableLabel: string | null; driveNumber: number | null; type: string; guestName?: string | null }) =>
      [o.tableLabel ? t("tableN", { label: o.tableLabel }) : o.type === "drive_thru" ? (o.driveNumber !== null ? t("driveN", { n: o.driveNumber }) : t("drive")) : t(o.type === "dine_in" ? "dineIn" : "takeaway"), o.guestName].filter(Boolean).join(" · "),
    [t],
  );
  return { t, locale, dir, money, neg, name, err, place };
}
