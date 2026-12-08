"use client";

import { hrDict } from "@/i18n/dictionaries/hr";
import { useT } from "@/i18n/client";
import { leaveDays, timeRange, type RequestWhat } from "@/lib/hr-requests";
import type { BadgeTone } from "@/components/ui";
import { useDayLabel } from "./shared";

export const REQUEST_TONE: Record<"pending" | "approved" | "rejected" | "cancelled", BadgeTone> = { pending: "warning", approved: "success", rejected: "danger", cancelled: "neutral" };

/** The dates (and hours) of a request, in words. */
export function useRequestText() {
  const t = useT(hrDict);
  const dayLabel = useDayLabel();
  const days = (n: number) => (n === 1 ? t("day1") : n === 2 ? t("day2") : t(n <= 10 ? "daysFew" : "daysMany", { n }));
  const when = (r: RequestWhat) =>
    r.kind === "departure" && r.fromMin !== null && r.toMin !== null
      ? `${dayLabel(r.fromDate)} · ${timeRange(r.fromMin, r.toMin)}`
      : `${r.fromDate === r.toDate ? dayLabel(r.fromDate) : `${dayLabel(r.fromDate)} – ${dayLabel(r.toDate)}`} · ${days(leaveDays(r))}`;
  return { when, what: (r: RequestWhat) => `${t(`kind_${r.kind}`)} · ${when(r)}` };
}
