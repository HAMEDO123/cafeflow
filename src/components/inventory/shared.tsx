"use client";

import { Search } from "@/components/ui/icons";
import { motion } from "motion/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { invDict } from "@/i18n/dictionaries/inventory";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { useEventStream, type StreamEvent } from "@/lib/use-event-stream";
import { baseUnitLabel, fmtQty, type Unit } from "./format";

/** Refreshes the server-rendered page (debounced) when stock, orders or the menu change. */
export function useLiveRefresh(url: string | null, filter?: (e: StreamEvent) => boolean, every = 350) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const last = useRef(0);
  const refresh = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => {
        last.current = Date.now();
        router.refresh();
      },
      Math.max(350, last.current + every - Date.now()),
    );
  }, [router, every]);
  return useEventStream(url, {
    onEvent: (e) => {
      if (filter ? filter(e) : e.type.startsWith("stock.") || e.type.startsWith("order.") || e.type === "menu.updated") refresh();
    },
    onReconnect: refresh,
  });
}

export type Level = "ok" | "low" | "out";

const levelTone: Record<Level, string> = {
  ok: "bg-action-soft text-success-ink",
  low: "bg-warning-soft text-warning",
  out: "bg-danger-soft text-danger-ink",
};
export const levelColor: Record<Level, string> = { ok: "bg-action", low: "bg-warning", out: "bg-danger" };

export function StatusChip({ level, negative }: { level: Level; negative?: boolean }) {
  const t = useT(invDict);
  return (
    <span className={cn("relative inline-flex h-7 items-center justify-self-start rounded-full px-2.5 text-[12px] font-semibold whitespace-nowrap", levelTone[level])}>
      {level === "out" && <span className="inv-pulse absolute inset-0 rounded-full bg-danger/30" aria-hidden />}
      {negative ? t("negative") : level === "ok" ? t("statusOk") : level === "low" ? t("statusLow") : t("statusOut")}
    </span>
  );
}

/** Level bar vs 2x par, animating its width. */
export function LevelBar({ ratio, level, className }: { ratio: number; level: Level; className?: string }) {
  return (
    <span className={cn("block h-2 flex-1 overflow-hidden rounded-full bg-control", className)}>
      <motion.span
        className={cn("block h-full origin-left rounded-full rtl:origin-right", levelColor[level])}
        initial={{ scaleX: 0 }}
        animate={{ scaleX: Math.max(0.02, Math.min(1, ratio)) }}
        transition={{ type: "spring", stiffness: 140, damping: 22 }}
      />
    </span>
  );
}

export function KpiCard({ label, value, sub, tone = "default", index = 0 }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "default" | "warning" | "danger" | "good"; index?: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...spring.sheet, delay: index * 0.07 }}
      className={cn(
        "rounded-tile border bg-surface px-4 py-3.5",
        tone === "warning" ? "border-warning/40" : tone === "danger" ? "border-danger/40" : tone === "good" ? "border-action/40" : "border-line",
      )}
    >
      <p className="text-[12px] text-ink-3">{label}</p>
      <p className="tabular mt-1 text-[26px] leading-tight font-bold">
        <bdi>{value}</bdi>
      </p>
      {sub && <p className="mt-0.5 truncate text-[12px] text-ink-4">{sub}</p>}
    </motion.div>
  );
}

export type SiteOption = { id: number; nameAr: string; nameEn: string; kind: "store" | "kitchen" };

/** Site chips that set ?site= in the URL (server components re-render). */
export function SiteChips({ sites, value, allowAll, param = "site" }: { sites: SiteOption[]; value: number | null; allowAll?: boolean; param?: string }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const go = (v: string) => {
    const next = new URLSearchParams(params.toString());
    next.set(param, v);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const chip = (key: string, label: string, active: boolean, kitchen?: boolean) => (
    <button
      key={key}
      type="button"
      onClick={() => go(key)}
      aria-pressed={active}
      className={cn(
        "relative inline-flex h-10 shrink-0 items-center rounded-full border px-3.5 text-[13px] font-semibold whitespace-nowrap transition-colors",
        active ? "border-season text-white" : kitchen ? "border-season-line text-season-ink hover:bg-season-soft" : "border-line-3 text-ink hover:border-line-hover",
      )}
    >
      {active && <motion.span layoutId={`site-chip-${param}`} transition={spring.thumb} className="absolute inset-0 rounded-full bg-season" />}
      <span className="relative">{label}</span>
    </button>
  );
  return (
    <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 py-0.5">
      {allowAll && chip("all", t("allBranches"), value === null)}
      {sites.map((s) => chip(String(s.id), pick(s, "name", locale), value === s.id, s.kind === "kitchen"))}
    </div>
  );
}

/** Check circle that draws itself (receive/transfer done, count sent). */
export function DoneCheck({ size = 84, label }: { size?: number; label?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 py-4 text-center">
      <svg width={size} height={size} viewBox="0 0 60 60" fill="none" stroke="#0E7A43" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <motion.circle cx="30" cy="30" r="25" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.6, ease: "easeOut" }} />
        <motion.path d="M19 31l7 7 15-16" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.4, delay: 0.45, ease: "easeOut" }} />
      </svg>
      {label && <p className="text-[20px] font-bold">{label}</p>}
    </div>
  );
}

export type CatalogItem = {
  id: number;
  nameAr: string;
  nameEn: string;
  baseUnit: Unit;
  costMf: number;
  category: string;
  isPrepared?: boolean;
  track?: boolean;
  purchaseUnitAr?: string;
  purchaseUnitEn?: string;
  purchaseFactor?: number;
  shelfLifeDays?: number | null;
};

/** Searchable item list (a combobox-like picker). */
export function ItemPicker({ items, value, onChange, label, placeholder, className, autoFocus }: { items: CatalogItem[]; value: number | null; onChange: (id: number) => void; label?: string; placeholder?: string; className?: string; autoFocus?: boolean }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const id = useId();
  const selected = items.find((i) => i.id === value) ?? null;
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const hits = s ? items.filter((i) => i.nameAr.includes(q.trim()) || i.nameEn.toLowerCase().includes(s)) : items;
    return hits.slice(0, 60);
  }, [items, q]);
  return (
    <div className={cn("relative flex flex-col gap-1.5", className)}>
      {label && (
        <label htmlFor={id} className="text-sm font-semibold text-ink-2">
          {label}
        </label>
      )}
      <div className="relative">
        <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-ink-4" aria-hidden />
        <input
          id={id}
          autoFocus={autoFocus}
          value={open ? q : selected ? pick(selected, "name", locale) : q}
          placeholder={placeholder ?? t("pickItem")}
          onFocus={() => {
            setOpen(true);
            setQ("");
          }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          className="h-[46px] w-full rounded-control border border-line bg-field ps-9 pe-3 text-[15px] text-ink placeholder:text-ink-4 focus:border-line-strong focus:outline-none"
        />
      </div>
      {open && (
        <ul id={`${id}-list`} role="listbox" className="absolute inset-x-0 top-full z-50 mt-1 max-h-64 overflow-y-auto rounded-control border border-line-2 bg-sheet py-1 shadow-pop">
          {list.length === 0 && <li className="px-3 py-2 text-sm text-ink-3">{t("noItems")}</li>}
          {list.map((i) => (
            <li key={i.id} role="option" aria-selected={i.id === value}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(i.id);
                  setOpen(false);
                  setQ("");
                }}
                className={cn("flex min-h-11 w-full items-center justify-between gap-3 px-3 text-start text-[14px] hover:bg-control", i.id === value && "bg-control")}
              >
                <span className="truncate">{pick(i, "name", locale)}</span>
                <span className="shrink-0 text-[12px] text-ink-4">{baseUnitLabel(i.baseUnit, t)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Numeric text field (accepts decimals; Latin digits). */
export function NumField({ label, value, onChange, suffix, className, min, step, inputMode = "decimal", autoFocus, ariaLabel }: { label?: string; value: string; onChange: (v: string) => void; suffix?: ReactNode; className?: string; min?: number; step?: number; inputMode?: "decimal" | "numeric"; autoFocus?: boolean; ariaLabel?: string }) {
  const id = useId();
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {label && (
        <label htmlFor={id} className="text-sm font-semibold text-ink-2">
          {label}
        </label>
      )}
      {/* LTR like the input, so the suffix sits on the side the input's end padding reserves. */}
      <div className="relative" dir="ltr">
        <input
          id={id}
          type="number"
          inputMode={inputMode}
          min={min}
          step={step ?? "any"}
          value={value}
          autoFocus={autoFocus}
          aria-label={ariaLabel}
          onChange={(e) => onChange(e.target.value)}
          dir="ltr"
          className={cn("tabular h-[46px] w-full rounded-control border border-line bg-field px-3 text-[15px] text-ink focus:border-line-strong focus:outline-none",
            // a one-sign suffix (×) doesn't need the room a unit word does
            typeof suffix === "string" && suffix.length <= 1 ? "pe-8" : suffix ? "pe-14" : undefined)}
        />
        {suffix && <span className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-[13px] text-ink-3">{suffix}</span>}
      </div>
    </div>
  );
}

/** "250 غ" with the unit label from the inventory dictionary. */
export function Qty({ qty, unit, className }: { qty: number; unit: Unit; className?: string }) {
  const t = useT(invDict);
  return (
    <bdi className={cn("tabular", className)}>
      {fmtQty(qty, unit, t)}
    </bdi>
  );
}
