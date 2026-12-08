"use client";

import { ChevronLeft, ChevronRight, Search } from "@/components/ui/icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invDict } from "@/i18n/dictionaries/inventory";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { displayQty, groupKeyOf, groupRows, LEVEL_TONE, levelCounts, unitKey, type BakeryStockItem } from "./bakery-stock";

type Level = BakeryStockItem["level"];

/**
 * One row of chips per group (what the bakery makes, then each category), with how many items and
 * how many are low or finished. Picking one shows only that group: no endless scrolling.
 * The row scrolls sideways: by touch, the mouse wheel, dragging, or the arrows at its ends.
 */
export function GroupChips({ rows, value, onChange }: { rows: BakeryStockItem[]; value: string; onChange: (key: string) => void }) {
  const t = useT(invDict);
  const { dir } = useLocale();
  const groups = groupRows(rows, t);
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);

  // Which ends have more chips past them (RTL scrolls with negative scrollLeft in Chrome and Safari).
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const pos = Math.abs(el.scrollLeft);
    setEdges({ start: pos > 2, end: max - pos > 2 });
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    // A vertical mouse wheel scrolls the row sideways while the pointer is over it.
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      el.scrollLeft += dir === "rtl" ? -e.deltaY : e.deltaY;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("scroll", measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("scroll", measure);
      ro.disconnect();
    };
  }, [dir, measure]);

  // Keep the picked chip in view (not on the first paint: the page shouldn't jump).
  const painted = useRef(false);
  useEffect(() => {
    if (!painted.current) {
      painted.current = true;
      return;
    }
    ref.current?.querySelector<HTMLElement>(`[data-group="${CSS.escape(value)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }, [value]);

  const page = (towardEnd: boolean) => {
    const el = ref.current;
    if (!el) return;
    const step = el.clientWidth * 0.7 * (towardEnd ? 1 : -1);
    el.scrollBy({ left: dir === "rtl" ? -step : step, behavior: "smooth" });
  };
  const Start = dir === "rtl" ? ChevronRight : ChevronLeft;
  const End = dir === "rtl" ? ChevronLeft : ChevronRight;

  return (
    <div className="relative" data-group-row>
      <div
        ref={ref}
        className="-mx-1 flex cursor-grab gap-1.5 overflow-x-auto scroll-smooth px-1 pb-1 select-none active:cursor-grabbing [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        role="tablist"
        aria-label={t("bkGroups")}
        data-group-chips
        onPointerDown={(e) => {
          if (e.pointerType !== "mouse" || !ref.current) return;
          drag.current = { x: e.clientX, left: ref.current.scrollLeft, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || !ref.current) return;
          const dx = e.clientX - d.x;
          if (Math.abs(dx) > 4) d.moved = true;
          if (d.moved) {
            ref.current.style.scrollBehavior = "auto";
            ref.current.scrollLeft = d.left - dx;
          }
        }}
        onPointerUp={() => {
          if (ref.current) ref.current.style.scrollBehavior = "";
          setTimeout(() => (drag.current = null), 0);
        }}
        onPointerLeave={() => {
          if (ref.current) ref.current.style.scrollBehavior = "";
          drag.current = null;
        }}
        onClickCapture={(e) => {
          // A drag isn't a tap on the chip under the pointer.
          if (drag.current?.moved) {
            e.stopPropagation();
            e.preventDefault();
          }
        }}
      >
        {groups.map((g) => {
          const short = g.rows.filter((r) => r.level !== "ok").length;
          const on = g.key === value;
          return (
            <button
              key={g.key}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => onChange(g.key)}
              data-group={g.key}
              className={cn("flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold whitespace-nowrap transition-colors", on ? "border-ink bg-ink text-bg" : "border-line bg-surface text-ink-2 hover:text-ink")}
            >
              {g.title}
              <span className={cn("tabular text-[12px]", on ? "opacity-70" : "text-ink-3")}>{g.rows.length}</span>
              {short > 0 && <span className="tabular grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-[11px] font-bold text-white">{short}</span>}
            </button>
          );
        })}
      </div>
      {edges.start && (
        <div className="pointer-events-none absolute inset-y-0 start-0 flex items-center bg-linear-to-r from-bg via-bg/90 to-transparent pe-6 rtl:bg-linear-to-l">
          <button type="button" onClick={() => page(false)} aria-label={t("bkScrollBack")} className="pointer-events-auto grid size-9 place-items-center rounded-full border border-line-strong bg-sheet shadow-pop" data-action="chips-back">
            <Start className="size-4" aria-hidden />
          </button>
        </div>
      )}
      {edges.end && (
        <div className="pointer-events-none absolute inset-y-0 end-0 flex items-center bg-linear-to-l from-bg via-bg/90 to-transparent ps-6 rtl:bg-linear-to-r">
          <button type="button" onClick={() => page(true)} aria-label={t("bkScrollMore")} className="pointer-events-auto grid size-9 place-items-center rounded-full border border-line-strong bg-sheet shadow-pop" data-action="chips-more">
            <End className="size-4" aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}

/** The first group, or the one with the most low/finished items when asked. */
export const firstGroup = (rows: BakeryStockItem[], t: Parameters<typeof groupRows>[1]) => groupRows(rows, t)[0]?.key ?? "made";

/** Read-only browser of the bakery's stock: totals as filters, group chips, search, compact grid. */
export function StockBrowser({ rows }: { rows: BakeryStockItem[] }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const [group, setGroup] = useState(() => firstGroup(rows, t));
  const [level, setLevel] = useState<Level | "all">("all");
  const [q, setQ] = useState("");
  const n = levelCounts(rows);
  const needle = q.trim().toLowerCase();
  // Searching or filtering by status looks across every group; otherwise one group at a time.
  const across = !!needle || level !== "all";
  const shown = useMemo(
    () => rows.filter((r) => (across || groupKeyOf(r) === group) && (level === "all" || r.level === level) && (!needle || r.nameAr.toLowerCase().includes(needle) || r.nameEn.toLowerCase().includes(needle))),
    [rows, group, level, needle, across],
  );
  if (!rows.length) return <p className="py-8 text-center text-ink-3">{t("bkEmpty")}</p>;
  return (
    <div className="flex flex-col gap-3" data-stock-browser>
      {/* One line: search, then the status filter with its counts. */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex h-11 min-w-[220px] flex-1 items-center gap-2 rounded-full border border-line bg-surface px-4">
          <Search className="size-4 text-ink-3" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("bkSearch")} className="h-full min-w-0 flex-1 bg-transparent text-[15px] focus:outline-none" />
        </label>
        <div className="flex rounded-full border border-line bg-surface p-1" role="group" aria-label={t("bkFilter")}>
          {(["all", "ok", "low", "out"] as const).map((f) => (
            <button key={f} type="button" aria-pressed={level === f} onClick={() => setLevel(f)} data-filter={f} className={cn("flex min-h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold whitespace-nowrap", level === f ? "bg-ink text-bg" : "text-ink-2 hover:text-ink")}>
              {f !== "all" && <span className={cn("size-2 rounded-full", LEVEL_TONE[f].dot)} aria-hidden />}
              {t(f === "all" ? "bkAll" : `lvl_${f}`)}
              <span className={cn("tabular text-[12px]", level === f ? "opacity-70" : "text-ink-3")}>{f === "all" ? rows.length : n[f]}</span>
            </button>
          ))}
        </div>
      </div>
      {!across && <GroupChips rows={rows} value={group} onChange={setGroup} />}
      {shown.length === 0 ? (
        <p className="py-8 text-center text-ink-3">{t("bkNoneHere")}</p>
      ) : (
        <ul className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3 [&>*]:min-w-0" data-bakery-stock>
          {shown.map((r) => (
            <li key={r.itemId} className="flex min-h-11 items-center gap-2.5 rounded-control border border-line bg-surface px-3 py-1.5" data-item={r.itemId} data-level={r.level}>
              <span className={cn("size-2.5 shrink-0 rounded-full", LEVEL_TONE[r.level].dot)} aria-label={t(`lvl_${r.level}`)} role="img" />
              <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold">{locale === "ar" ? r.nameAr : r.nameEn}</span>
              <span className={cn("tabular shrink-0 text-[14px] font-bold", r.level === "out" ? "text-danger-ink" : r.level === "low" ? "text-season-ink" : "")}>
                {displayQty(r.baseUnit, r.onHand)} <span className="text-[11px] font-medium text-ink-3">{t(unitKey(r.baseUnit))}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
