"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { adminDict } from "@/i18n/dictionaries/admin";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { Select } from "./ui";

export type BranchOption = { id: number; nameAr: string; nameEn: string };

/** Branch picker that writes ?branch=<id> (or removes it for "all branches"). */
export function BranchSelect({ branches, value, allowAll, param = "branch" }: { branches: BranchOption[]; value: number | null; allowAll?: boolean; param?: string }) {
  const t = useT(adminDict);
  const { locale } = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  return (
    <Select
      aria-label={t("branch")}
      value={value ?? ""}
      className="min-w-48"
      onChange={(e) => {
        const params = new URLSearchParams(search.toString());
        if (e.target.value) params.set(param, e.target.value);
        else params.delete(param);
        const qs = params.toString();
        router.push(qs ? `${pathname}?${qs}` : pathname);
      }}
    >
      {allowAll && <option value="">{t("allBranches")}</option>}
      {branches.map((b) => (
        <option key={b.id} value={b.id}>
          {pick(b, "name", locale)}
        </option>
      ))}
    </Select>
  );
}

/** Date picker that writes ?date=YYYY-MM-DD. */
export function DateSelect({ value, max }: { value: string; max: string }) {
  const t = useT(adminDict);
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  return (
    <input
      type="date"
      aria-label={t("date")}
      value={value}
      max={max}
      onChange={(e) => {
        const params = new URLSearchParams(search.toString());
        if (e.target.value && e.target.value !== max) params.set("date", e.target.value);
        else params.delete("date");
        const qs = params.toString();
        router.push(qs ? `${pathname}?${qs}` : pathname);
      }}
      className="h-[46px] rounded-control border border-line bg-field px-3 text-base text-ink focus:border-line-strong focus:outline-none"
    />
  );
}

const shift = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Date range picker for reports: quick presets + from/to inputs, written as ?from=&to=. */
export function RangeSelect({ from, to, today }: { from: string; to: string; today: string }) {
  const t = useT(adminDict);
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const go = (f: string, tt: string) => {
    const params = new URLSearchParams(search.toString());
    if (f > tt) [f, tt] = [tt, f];
    params.set("from", f);
    params.set("to", tt);
    router.push(`${pathname}?${params.toString()}`);
  };
  const monthStart = `${today.slice(0, 7)}-01`;
  const lastMonthEnd = shift(monthStart, -1);
  const presets: [string, string, string][] = [
    [t("rangeToday"), today, today],
    [t("rangeYesterday"), shift(today, -1), shift(today, -1)],
    [t("range7"), shift(today, -6), today],
    [t("range30"), shift(today, -29), today],
    [t("rangeMonth"), monthStart, today],
    [t("rangeLastMonth"), `${lastMonthEnd.slice(0, 7)}-01`, lastMonthEnd],
  ];
  const input = "h-11 rounded-control border border-line bg-field px-2.5 text-[15px] text-ink focus:border-line-strong focus:outline-none";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        {presets.map(([label, f, tt]) => {
          const active = f === from && tt === to;
          return (
            <button
              key={label}
              type="button"
              aria-pressed={active}
              onClick={() => go(f, tt)}
              className={
                active
                  ? "min-h-10 rounded-full border border-season bg-season-soft px-3.5 text-sm font-semibold text-season-ink"
                  : "min-h-10 rounded-full border border-line px-3.5 text-sm text-ink-2 hover:border-line-strong hover:text-ink"
              }
            >
              {label}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
        <label className="flex items-center gap-1.5">
          {t("rangeFrom")}
          <input type="date" value={from} max={today} onChange={(e) => e.target.value && go(e.target.value, to)} className={input} />
        </label>
        <label className="flex items-center gap-1.5">
          {t("rangeTo")}
          <input type="date" value={to} max={today} onChange={(e) => e.target.value && go(from, e.target.value)} className={input} />
        </label>
      </div>
    </div>
  );
}
