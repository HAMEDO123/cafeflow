"use client";

import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CalendarDays, Languages, Printer, Search, Sun, type LucideIcon } from "@/components/ui/icons";
import { usePortal } from "@/components/portal/portal-context";
import { Dialog, Money } from "@/components/ui";
import { Roll } from "@/components/ui/roll";
import { adminDict } from "@/i18n/dictionaries/admin";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { useTheme } from "@/lib/use-theme";
import type { QuickAnswer } from "@/server/pulse";

export type CommandPage = { href: string; label: string; icon: LucideIcon; group: string };
export type CommandBranch = { id: number; nameAr: string; nameEn: string };

const norm = (s: string) => s.toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[ً-ْ]/g, "").trim();
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** "مبيعات الغربية امبارح", "westside last week", "اليوم"… -> a branch and a range of days. */
function understand(q: string, branches: CommandBranch[]): { branch: CommandBranch | null; from: string; to: string; key: "cmdToday" | "cmdYesterday" | "cmdWeek" | "cmdMonth" } | null {
  const s = norm(q);
  if (s.length < 2) return null;
  const branch = branches.find((b) => [b.nameAr, b.nameEn].some((n) => norm(n).split(/\s+/).some((w) => w.length > 2 && s.includes(w.replace(/^ال/, ""))))) ?? null;
  const today = new Date(Date.now() - 3600_000); // business day: 04:00 in Amman (UTC+3)
  const back = (n: number) => iso(new Date(today.getTime() - n * 864e5));
  const has = (...w: string[]) => w.some((x) => s.includes(norm(x)));
  if (has("امبارح", "مبارح", "أمس", "yesterday")) return { branch, from: back(1), to: back(1), key: "cmdYesterday" };
  if (has("اسبوع", "الأسبوع", "week", "7")) return { branch, from: back(6), to: back(0), key: "cmdWeek" };
  if (has("شهر", "month", "30")) return { branch, from: back(29), to: back(0), key: "cmdMonth" };
  if (has("اليوم", "هلا", "هسا", "مبيعات", "بيع", "كم", "today", "sales", "how")) return { branch, from: back(0), to: back(0), key: "cmdToday" };
  return branch ? { branch, from: back(0), to: back(0), key: "cmdToday" } : null;
}

/** Ctrl+K: go anywhere, do anything, and ask for figures in plain words. */
export function CommandMenu({ pages, branches, open, onOpen, onClose }: { pages: CommandPage[]; branches: CommandBranch[]; open: boolean; onOpen: () => void; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.code !== "KeyK") return;
      e.preventDefault();
      if (open) onClose();
      else onOpen();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open, onOpen, onClose]);
  return (
    <Dialog open={open} onClose={onClose} hideClose className="mt-[9vh] mb-auto w-[min(620px,calc(100%-24px))] rounded-[26px]" bodyClassName="p-0">
      {open && <Body pages={pages} branches={branches} onClose={onClose} />}
    </Dialog>
  );
}

type Row = { id: string; label: string; hint?: string; icon: ReactNode; run: () => void };

function Body({ pages, branches, onClose }: { pages: CommandPage[]; branches: CommandBranch[]; onClose: () => void }) {
  const t = useT(adminDict);
  const { locale, toggleLocale } = useLocale();
  const { toggleTheme } = useTheme();
  const { base, portal } = usePortal();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; data: QuickAnswer } | null>(null);
  const list = useRef<HTMLDivElement>(null);

  const go = useCallback(
    (href: string) => {
      onClose();
      router.push(href);
    },
    [onClose, router],
  );
  const asked = useMemo(() => understand(q, branches), [q, branches]);
  const askKey = asked ? `${asked.branch?.id ?? 0}:${asked.from}:${asked.to}` : "";
  useEffect(() => {
    if (!asked) return;
    let off = false;
    const id = setTimeout(async () => {
      const data = await api<QuickAnswer>(`/api/admin/quick?from=${asked.from}&to=${asked.to}${asked.branch ? `&branch=${asked.branch.id}` : ""}`, { app: portal }).catch(() => null);
      if (!off && data) setAnswer({ key: askKey, data });
    }, 180);
    return () => {
      off = true;
      clearTimeout(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askKey, portal]);

  const rows = useMemo<Row[]>(() => {
    const s = norm(q);
    const hit = (label: string) => !s || norm(label).includes(s);
    const branchParam = asked?.branch ? `&branch=${asked.branch.id}` : "";
    return [
      ...(asked ? [{ id: "report", label: t("cmdOpenReport"), hint: asked.branch ? pick(asked.branch, "name", locale) : undefined, icon: <CalendarDays className="size-5" aria-hidden />, run: () => go(`${base}/reports?from=${asked.from}&to=${asked.to}${branchParam}`) }] : []),
      ...pages.filter((p) => hit(p.label) || hit(p.group)).map((p) => ({ id: p.href, label: p.label, hint: p.group, icon: <p.icon className="size-5" aria-hidden />, run: () => go(p.href) })),
      ...[
        { id: "print", label: t("printDayReport"), icon: <Printer className="size-5" aria-hidden />, run: () => go(`${base}/print/day`) },
        { id: "theme", label: t("cmdTheme"), icon: <Sun className="size-5" aria-hidden />, run: () => toggleTheme() },
        { id: "lang", label: t("cmdLanguage"), icon: <Languages className="size-5" aria-hidden />, run: () => (toggleLocale(), onClose()) },
      ].filter((r) => hit(r.label)),
    ];
  }, [q, asked, pages, base, go, locale, onClose, t, toggleLocale, toggleTheme]);
  const sel = Math.min(at, Math.max(0, rows.length - 1));
  useEffect(() => {
    void list.current?.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);
  const a = asked && answer?.key === askKey ? answer.data : null;

  return (
    <div
      onKeyDown={(e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          setAt((sel + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % Math.max(1, rows.length));
        } else if (e.key === "Enter") {
          e.preventDefault();
          rows[sel]?.run();
        }
      }}
    >
      <label className="flex h-16 items-center gap-3 border-b border-line px-5">
        <Search className="size-5 shrink-0 text-season-ink" aria-hidden />
        <input
          autoFocus
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setAt(0);
          }}
          placeholder={t("cmdPlaceholder")}
          data-command-input
          className="min-w-0 flex-1 bg-transparent text-[17px] text-ink outline-none placeholder:text-ink-4"
        />
        <kbd className="rounded-md border border-line-strong px-1.5 py-0.5 text-[11px] text-ink-3">Esc</kbd>
      </label>
      <AnimatePresence initial={false}>
        {asked && (
          <motion.div key="answer" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: "spring", stiffness: 340, damping: 34 }} className="overflow-hidden border-b border-line">
            <div className="bg-season-soft/60 px-5 py-4" data-command-answer>
              <p className="text-xs font-semibold text-season-ink">
                {asked.branch ? pick(asked.branch, "name", locale) : t("allBranches")} · {t(asked.key)}
              </p>
              {a ? (
                <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mt-1 flex flex-wrap items-end gap-x-6 gap-y-1">
                  <Roll text={formatMoney(a.sales, locale)} className="text-[32px] leading-tight font-bold" />
                  <span className="pb-1.5 text-sm text-ink-2">{t("ordersCount", { count: a.orders })}</span>
                  {a.before > 0 && (
                    <span className={cn("pb-1.5 text-sm font-bold", a.sales >= a.before ? "text-success-ink" : "text-danger-ink")}>
                      {`${a.sales >= a.before ? "▲" : "▼"} ${Math.abs(Math.round(((a.sales - a.before) / a.before) * 100))}%`} <span className="font-normal text-ink-3">{t("cmdVsBefore")}</span>
                    </span>
                  )}
                  {a.top && (
                    <span className="w-full text-sm text-ink-2">
                      {t("cmdTop", { name: pick(a.top, "name", locale), n: a.top.qty })} · {t("averageOrder")} <Money fils={a.average} />
                    </span>
                  )}
                </motion.div>
              ) : (
                <div className="skeleton mt-2 h-9 w-48" />
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <div ref={list} className="max-h-[min(380px,46vh)] overflow-y-auto p-2" role="listbox">
        {rows.map((r, i) => (
          <motion.button
            layout="position"
            key={r.id}
            type="button"
            role="option"
            aria-selected={i === sel}
            data-i={i}
            data-row
            onMouseMove={() => setAt(i)}
            onClick={r.run}
            aria-current={i === sel ? "page" : undefined}
            className="relative flex min-h-12 w-full items-center gap-3 rounded-2xl px-3 text-start text-[15px]"
          >
            {i === sel && <motion.span layoutId="cmd-sel" transition={{ type: "spring", stiffness: 620, damping: 44 }} className="absolute inset-0 rounded-2xl bg-control" />}
            <span className={cn("relative grid size-9 place-items-center rounded-xl bg-field", i === sel && "text-season-ink")}>{r.icon}</span>
            <span className="relative flex-1 font-semibold">{r.label}</span>
            {r.hint && <span className="relative text-xs text-ink-4">{r.hint}</span>}
          </motion.button>
        ))}
        {rows.length === 0 && <p className="py-8 text-center text-sm text-ink-3">{t("cmdNothing")}</p>}
      </div>
      <p className="border-t border-line px-5 py-2.5 text-xs text-ink-4">{t("cmdHint")}</p>
    </div>
  );
}
