"use client";

import { Check, Minus, Plus, Search } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { displayQty, groupKeyOf, groupRows, LEVEL_TONE, levelCounts, unitKey, type BakeryStockItem } from "@/components/inventory/bakery-stock";
import { firstGroup, GroupChips } from "@/components/inventory/stock-browser";
import { usePortal } from "@/components/portal/portal-context";
import { useToast } from "@/components/ui/toast";
import { invDict } from "@/i18n/dictionaries/inventory";
import { useLocale, useT } from "@/i18n/client";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";

type Filter = "all" | BakeryStockItem["level"];
type Edit = { qty: number; state: "pending" | "saving" | "saved" | "error" };

/** Back to base units (g / ml / pcs) from what is shown (kg / L / pcs). */
const toBase = (u: BakeryStockItem["baseUnit"], shown: number) => (u === "pcs" ? Math.round(shown) : Math.round(shown * 1000));
const stepOf = (u: BakeryStockItem["baseUnit"]) => (u === "pcs" ? 1 : 0.5);
const levelFor = (qty: number, par: number): BakeryStockItem["level"] => (qty <= 0 ? "out" : qty < par ? "low" : "ok");

/**
 * The bakery's stock screen: everything it has, what's low or finished, and the quantity of each
 * item set right there (+ / − or type it). Saves on its own a moment after the last change.
 */
export function LevelsTab({ rows }: { rows: BakeryStockItem[] }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const [edits, setEdits] = useState<Record<number, Edit>>({});
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [group, setGroup] = useState(() => firstGroup(rows, t));
  // What each row shows: a local edit while it saves, else the server's number.
  const live = useMemo(
    () =>
      rows.map((r) => {
        const e = edits[r.itemId];
        const onHand = e ? e.qty : r.onHand;
        return { ...r, onHand, level: levelFor(onHand, r.par) };
      }),
    [rows, edits],
  );
  // A saved change stays on screen until the refreshed numbers show it.
  useEffect(() => {
    setEdits((all) => {
      let changed = false;
      const next = { ...all };
      for (const r of rows) {
        const e = next[r.itemId];
        if (e?.state === "saved" && Math.abs(e.qty - r.onHand) < 0.001) {
          delete next[r.itemId];
          changed = true;
        }
      }
      return changed ? next : all;
    });
  }, [rows]);
  const needle = q.trim().toLowerCase();
  // Searching or filtering by status looks across every group; otherwise one group at a time.
  const across = !!needle || filter !== "all";
  const shown = live.filter((r) => (across || groupKeyOf(r) === group) && (filter === "all" || r.level === filter) && (!needle || r.nameAr.toLowerCase().includes(needle) || r.nameEn.toLowerCase().includes(needle)));
  const n = levelCounts(live);

  return (
    <div className="mx-auto max-w-[1600px] px-4 pt-4 md:px-8" data-levels>
      <h1 className="text-[22px] font-bold">{t("bkTitle")}</h1>
      <p className="mt-0.5 text-[13px] text-ink-3">{t("bkHint")}</p>

      <div className="sticky top-0 z-10 -mx-4 mt-3 bg-bg/95 px-4 pt-1 pb-3 backdrop-blur md:-mx-8 md:px-8">
        <div className="grid grid-cols-4 gap-1.5" role="group" aria-label={t("bkFilter")}>
          {(["all", "ok", "low", "out"] as const).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              data-filter={f}
              className={cn("flex min-h-[54px] flex-col items-center justify-center rounded-tile border px-1 transition-colors", filter === f ? "border-ink bg-ink text-bg" : "border-line bg-surface text-ink-2")}
            >
              <span className="flex items-center gap-1 text-[12px] font-semibold">
                {f !== "all" && <span className={cn("size-2 rounded-full", LEVEL_TONE[f].dot)} aria-hidden />}
                {t(f === "all" ? "bkAll" : `lvl_${f}`)}
              </span>
              <span className="tabular text-[18px] leading-tight font-bold">{f === "all" ? live.length : n[f]}</span>
            </button>
          ))}
        </div>
        <label className="mt-2 flex h-11 items-center gap-2 rounded-full border border-line bg-surface px-4">
          <Search className="size-4 text-ink-3" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("bkSearch")} className="h-full min-w-0 flex-1 bg-transparent text-[15px] focus:outline-none" />
        </label>
        {!across && (
          <div className="mt-2">
            <GroupChips rows={live} value={group} onChange={setGroup} />
          </div>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="py-12 text-center text-ink-3">{t("bkNoneHere")}</p>
      ) : (
        <div className="flex flex-col gap-4 pb-6">
          {groupRows(shown, t).map((g) => (
            <section key={g.key}>
              {across && (
                <h2 className="mb-1.5 text-[13px] font-bold text-ink-3">
                  {g.title} <span className="tabular font-normal">({g.rows.length})</span>
                </h2>
              )}
              <ul className="grid gap-2 md:grid-cols-2 [&>*]:min-w-0">
                {g.rows.map((r) => (
                  <LevelRow key={r.itemId} row={r} edit={edits[r.itemId]} setEdit={(e) => setEdits((all) => ({ ...all, [r.itemId]: e }))} locale={locale} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function LevelRow({ row, edit, setEdit, locale }: { row: BakeryStockItem; edit?: Edit; setEdit: (e: Edit) => void; locale: "ar" | "en" }) {
  const t = useT(invDict);
  const toast = useToast();
  const { portal } = usePortal();
  const [typing, setTyping] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const shownQty = displayQty(row.baseUnit, row.onHand);

  const save = (qty: number) => {
    clearTimeout(timer.current);
    setEdit({ qty, state: "pending" });
    timer.current = setTimeout(async () => {
      setEdit({ qty, state: "saving" });
      try {
        await api("/api/inventory/level", { body: { itemId: row.itemId, qty }, app: portal });
        setEdit({ qty, state: "saved" });
      } catch {
        setEdit({ qty, state: "error" });
        toast.error(t("bkSaveFailed"));
      }
    }, 800);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  const bump = (dir: 1 | -1) => save(Math.max(0, toBase(row.baseUnit, shownQty + dir * stepOf(row.baseUnit))));
  const commitTyping = () => {
    if (typing === null) return;
    const v = Number(typing.replace(",", "."));
    setTyping(null);
    if (Number.isFinite(v) && v >= 0 && v !== shownQty) save(toBase(row.baseUnit, v));
  };

  return (
    <motion.li layout className={cn("flex min-w-0 items-center gap-3 rounded-tile border bg-surface px-3 py-2", row.level === "out" ? "border-danger/40" : row.level === "low" ? "border-season-line" : "border-line")} data-item={row.itemId} data-level={row.level}>
      {/* One line: status dot, name, and a small saving mark. */}
      <span className={cn("size-2.5 shrink-0 rounded-full", LEVEL_TONE[row.level].dot)} role="img" aria-label={t(`lvl_${row.level}`)} title={t(`lvl_${row.level}`)} data-level-dot={row.level} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-bold">{locale === "ar" ? row.nameAr : row.nameEn}</p>
        <AnimatePresence>
          {edit && (
            <motion.span key={edit.state} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className={cn("flex items-center gap-1 text-[11.5px] font-semibold", edit.state === "error" ? "text-danger-ink" : edit.state === "saved" ? "text-success-ink" : "text-ink-3")} data-save={edit.state}>
              {edit.state === "saved" && <Check className="size-3" aria-hidden />}
              {t(`bkSave_${edit.state}`)}
            </motion.span>
          )}
        </AnimatePresence>
      </div>
      <div className="flex shrink-0 items-center gap-1.5" dir="ltr">
        <button type="button" onClick={() => bump(-1)} disabled={row.onHand <= 0} aria-label={t("bkLess")} className="grid size-10 place-items-center rounded-full border border-line-strong bg-key disabled:opacity-35" data-action="less">
          <Minus className="size-4" aria-hidden />
        </button>
        {typing !== null ? (
          <input
            autoFocus
            inputMode="decimal"
            value={typing}
            onChange={(e) => setTyping(e.target.value)}
            onBlur={commitTyping}
            onKeyDown={(e) => e.key === "Enter" && commitTyping()}
            aria-label={t("bkQty")}
            className="tabular h-10 w-[72px] rounded-control border border-season bg-input text-center text-[18px] font-bold focus:outline-none"
            data-qty-input
          />
        ) : (
          <button type="button" onClick={() => setTyping(String(shownQty))} className="tabular flex h-10 min-w-[72px] flex-col items-center justify-center rounded-control px-2 hover:bg-control" aria-label={t("bkQty")} data-action="type-qty">
            <span className="text-[19px] leading-none font-bold">{shownQty}</span>
            <span className="text-[11px] text-ink-3">{t(unitKey(row.baseUnit))}</span>
          </button>
        )}
        <button type="button" onClick={() => bump(1)} aria-label={t("bkMore")} className="grid size-10 place-items-center rounded-full bg-action text-white" data-action="more">
          <Plus className="size-4" aria-hidden />
        </button>
      </div>
    </motion.li>
  );
}
