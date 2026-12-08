"use client";

import { QrCode, ChevronLeft, ChevronRight, ListChecks, Minus, Plus, Search, Send, Store } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState } from "react";
import { useToast } from "@/components/ui";
import { fmtQty, shortDate, type Unit } from "@/components/inventory/format";
import { DoneCheck } from "@/components/inventory/shared";
import { invDict } from "@/i18n/dictionaries/inventory";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { DriverFields, driverBody, driverComplete, useDriver } from "./driver-fields";
import { useStockCall } from "./use-stock-call";

export type SendSite = { id: number; nameAr: string; nameEn: string; kind: "store" | "kitchen" };
export type SendBatch = { batchId: number; itemId: number; nameAr: string; nameEn: string; baseUnit: Unit; category: string; qty: number; expiresOn: string | null; locationId: number };
export type SendPlan = { branchId: number; lines: { itemId: number; need: number }[] }[];
type Loc = { id: number; nameAr: string; nameEn: string };
type Row = { itemId: number; nameAr: string; nameEn: string; baseUnit: Unit; category: string; available: number; oldest: string | null; locs: number[]; planNeed: number };

/** Typed in kg / L for g / ml items. */
const bigFactor = (u: Unit) => (u === "pcs" ? 1 : 1000);
const round = (n: number) => Math.round(n * 10_000) / 10_000;

/**
 * /stock "إرسال": send a transfer from this site to another one (branch -> branch, or the
 * bakery's dispatch to a branch). Pick the destination, the source location and the items
 * (FIFO batches: the earliest expiry leaves first), review, send. The destination sees it in
 * its Receive tab; admin sees it in the inventory transfers tab.
 */
export function SendTab({ site, dests, locations, stock, plan }: { site: SendSite; dests: SendSite[]; locations: Loc[]; stock: SendBatch[]; plan: SendPlan }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const toast = useToast();
  const { call, busy } = useStockCall();
  const [step, setStep] = useState<0 | 1 | 2 | 3>(0);
  const [dest, setDest] = useState<number | null>(null);
  const [loc, setLoc] = useState<number | null>(null);
  const [qty, setQty] = useState<Record<number, number>>({});
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [note, setNote] = useState("");
  const [q, setQ] = useState("");
  const [sent, setSent] = useState<{ dest: string; lines: number; id: number | null } | null>(null);
  const [driver] = useDriver();
  const [driverAsked, setDriverAsked] = useState(false);
  const destSite = dests.find((d) => d.id === dest) ?? null;
  const planFor = (id: number | null) => plan.find((p) => p.branchId === id)?.lines ?? [];
  const locName = (id: number | null) => {
    const l = locations.find((x) => x.id === id);
    return l ? pick(l, "name", locale) : t("allLocations");
  };

  /** Items with stock in the chosen scope (one location or the whole site), plan items first. */
  const rows = useMemo<Row[]>(() => {
    const need = new Map((plan.find((p) => p.branchId === dest)?.lines ?? []).map((l) => [l.itemId, l.need]));
    const by = new Map<number, Row>();
    for (const b of stock) {
      if (b.qty <= 0 || (loc !== null && b.locationId !== loc)) continue;
      const r = by.get(b.itemId) ?? { itemId: b.itemId, nameAr: b.nameAr, nameEn: b.nameEn, baseUnit: b.baseUnit, category: b.category, available: 0, oldest: null, locs: [], planNeed: need.get(b.itemId) ?? 0 };
      r.available = round(r.available + b.qty);
      if (b.expiresOn && (!r.oldest || b.expiresOn < r.oldest)) r.oldest = b.expiresOn;
      if (!r.locs.includes(b.locationId)) r.locs.push(b.locationId);
      by.set(b.itemId, r);
    }
    return [...by.values()].sort((a, b) => Number(b.planNeed > 0) - Number(a.planNeed > 0) || Number(b.category === "bakery") - Number(a.category === "bakery") || a.nameAr.localeCompare(b.nameAr, "ar"));
  }, [stock, loc, dest, plan]);
  const rowOf = useMemo(() => new Map(rows.map((r) => [r.itemId, r])), [rows]);
  const picked = Object.entries(qty)
    .map(([id, v]) => ({ row: rowOf.get(Number(id)), qty: v }))
    .filter((x): x is { row: Row; qty: number } => !!x.row && x.qty > 0);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? rows.filter((r) => r.nameAr.includes(q.trim()) || r.nameEn.toLowerCase().includes(s)) : rows;
  }, [rows, q]);
  const locsWithStock = locations.filter((l) => stock.some((b) => b.locationId === l.id && b.qty > 0));

  const setItem = (r: Row, v: number) => setQty((m) => ({ ...m, [r.itemId]: Math.max(0, Math.min(r.available, round(v))) }));
  const stepOf = (r: Row) => (r.baseUnit === "pcs" ? 1 : r.available >= 5000 ? 500 : 100);
  const chooseLoc = (id: number | null) => {
    setLoc(id);
    // Keep what still fits in the new scope.
    setQty((m) => {
      const next: Record<number, number> = {};
      for (const [k, v] of Object.entries(m)) {
        const avail = stock.filter((b) => b.itemId === Number(k) && b.qty > 0 && (id === null || b.locationId === id)).reduce((s, b) => s + b.qty, 0);
        if (avail > 0 && v > 0) next[Number(k)] = Math.min(v, round(avail));
      }
      return next;
    });
  };
  const fillFromPlan = () => {
    const next = { ...qty };
    let n = 0;
    for (const l of planFor(dest)) {
      const r = rowOf.get(l.itemId);
      if (!r) continue;
      next[l.itemId] = Math.min(r.available, l.need);
      n += 1;
    }
    setQty(next);
    toast.success(t("planFilled", { n }));
  };
  const reset = () => {
    setStep(0);
    setDest(null);
    setQty({});
    setDrafts({});
    setNote("");
    setSent(null);
    setQ("");
  };
  const send = async () => {
    if (!dest || !picked.length) return;
    if (!driverComplete(driver)) return setDriverAsked(true);
    const out = await call<{ id?: number }>("/api/inventory/transfers", { toBranchId: dest, note: note.trim() || null, driver: driverBody(driver), lines: picked.map((p) => ({ itemId: p.row.itemId, qty: p.qty, locationId: loc })) });
    if (out) {
      setSent({ dest: destSite ? pick(destSite, "name", locale) : "", lines: picked.length, id: out.id ?? null });
      setStep(3);
    }
  };

  const steps = [t("stepDest"), t("stepItems"), t("stepReview")];
  const Back = locale === "ar" ? ChevronRight : ChevronLeft;

  return (
    <div className="flex flex-col">
      {step < 3 && (
        <div className="flex flex-col gap-3 px-4 pt-4 pb-2 md:px-8">
          <div>
            <p className="text-[12px] text-ink-3">{pick(site, "name", locale)}</p>
            <h1 className="text-[22px] font-bold">{t("sendTitle")}</h1>
          </div>
          <ol className="grid grid-cols-3 gap-2" aria-label={t("sendTitle")}>
            {steps.map((label, i) => (
              <li key={label} className="flex flex-col gap-1.5" aria-current={step === i ? "step" : undefined}>
                <span className="relative block h-1.5 overflow-hidden rounded-full bg-control">
                  <motion.span className="absolute inset-0 origin-left rounded-full bg-season rtl:origin-right" initial={false} animate={{ scaleX: step >= i ? 1 : 0 }} transition={spring.sheet} />
                </span>
                <span className={cn("text-[11px] font-semibold", step >= i ? "text-ink" : "text-ink-4")}>
                  {i + 1}. {label}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}

      <AnimatePresence mode="wait" initial={false}>
        {step === 0 && (
          <motion.div key="dest" initial={{ opacity: 0, x: locale === "ar" ? -20 : 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: locale === "ar" ? 20 : -20 }} transition={spring.sheet} className="flex flex-col gap-2.5 px-4 pt-2 pb-8 md:px-8">
            <h2 className="text-[16px] font-bold">{t("whereTo")}</h2>
            {dests.map((d, i) => {
              const lines = planFor(d.id);
              return (
                <motion.button
                  key={d.id}
                  type="button"
                  whileTap={{ scale: 0.98 }}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ ...spring.sheet, delay: Math.min(i, 8) * 0.04 }}
                  onClick={() => {
                    setDest(d.id);
                    setStep(1);
                  }}
                  className="flex min-h-[64px] items-center gap-3 rounded-[16px] border border-line bg-sheet px-3.5 py-3 text-start hover:border-line-hover"
                  data-dest={d.id}
                >
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-control text-ink-2">
                    <Store className="size-[18px]" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-bold">{pick(d, "name", locale)}</span>
                    {site.kind === "kitchen" && <span className={cn("block text-[12px]", lines.length ? "font-semibold text-season-ink" : "text-ink-4")}>{lines.length ? t("planNeeds", { n: lines.length }) : t("noPlanNeeds")}</span>}
                  </span>
                  <Back className="size-4 shrink-0 rotate-180 text-ink-4" aria-hidden />
                </motion.button>
              );
            })}
          </motion.div>
        )}

        {step === 1 && destSite && (
          <motion.div key="items" initial={{ opacity: 0, x: locale === "ar" ? -20 : 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: locale === "ar" ? 20 : -20 }} transition={spring.sheet} className="flex flex-col gap-3 px-4 pt-1 pb-36 md:px-8">
            <div className="flex items-center justify-between gap-2 rounded-[14px] border border-line bg-surface px-3.5 py-2.5">
              <span className="min-w-0 truncate text-[14px]">
                <span className="text-ink-3">{t("to")} </span>
                <b>{pick(destSite, "name", locale)}</b>
              </span>
              <button type="button" onClick={() => setStep(0)} className="h-8 shrink-0 rounded-full border border-line-3 px-3 text-[12px] font-semibold">
                {t("changeDest")}
              </button>
            </div>
            {site.kind === "kitchen" && planFor(dest).length > 0 && (
              <motion.button whileTap={{ scale: 0.98 }} type="button" onClick={fillFromPlan} className="flex min-h-12 items-center justify-center gap-2 rounded-[14px] border border-season-line bg-season-soft px-3 text-[14px] font-bold text-season-ink" data-action="fill-plan">
                <ListChecks className="size-4" aria-hidden />
                {t("fillFromPlan")} · {t("planNeeds", { n: planFor(dest).length })}
              </motion.button>
            )}
            <div>
              <p className="mb-1.5 text-[12px] font-semibold text-ink-3">{t("fromWhere")}</p>
              <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
                {[{ id: null as number | null, label: t("allLocations") }, ...locsWithStock.map((l) => ({ id: l.id as number | null, label: pick(l, "name", locale) }))].map((c) => (
                  <motion.button whileTap={{ scale: 0.95 }} key={String(c.id)} type="button" onClick={() => chooseLoc(c.id)} aria-pressed={loc === c.id} className={cn("relative h-9 shrink-0 rounded-full border px-3.5 text-[13px] font-semibold whitespace-nowrap", loc === c.id ? "border-season text-white" : "border-line-3")}>
                    {loc === c.id && <motion.span layoutId="send-loc" transition={spring.thumb} className="absolute inset-0 rounded-full bg-season" />}
                    <span className="relative">{c.label}</span>
                  </motion.button>
                ))}
              </div>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-ink-4" aria-hidden />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("search")} className="h-11 w-full rounded-full border border-line bg-field ps-9 pe-4 text-[15px] text-ink focus:outline-none" />
            </div>
            <p className="text-[11px] text-ink-4">{t("sendFifoHint")}</p>
            {shown.length === 0 && <p className="rounded-[16px] border border-line bg-sheet py-10 text-center text-ink-3">{t("noStockToSend")}</p>}
            {shown.slice(0, 120).map((r, k) => {
              const v = qty[r.itemId] ?? 0;
              const f = bigFactor(r.baseUnit);
              const on = v > 0;
              return (
                <motion.div key={`${loc}-${r.itemId}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.sheet, delay: Math.min(k, 10) * 0.03 }} className={cn("rounded-[16px] border bg-sheet p-3 transition-colors", on ? "border-season-line bg-surface" : "border-line")} data-send-item={r.itemId}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[15px] font-bold">{pick(r, "name", locale)}</p>
                      <p className="truncate text-[12px] text-ink-4">
                        <bdi>{t("available", { qty: fmtQty(r.available, r.baseUnit, t) })}</bdi>
                        {loc === null && r.locs.length > 0 && ` · ${r.locs.map((id) => locName(id)).join("، ")}`}
                      </p>
                      {r.oldest && <p className="text-[11px] text-ink-4">{t("oldestBatch", { date: shortDate(r.oldest, locale) })}</p>}
                    </div>
                    {r.planNeed > 0 && <span className="shrink-0 rounded-full bg-season-soft px-2 py-0.5 text-[11px] font-semibold text-season-ink"><bdi>{t("planNeed", { qty: fmtQty(r.planNeed, r.baseUnit, t) })}</bdi></span>}
                  </div>
                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <motion.button whileTap={{ scale: 0.85 }} type="button" aria-label="−" disabled={!on} onClick={() => setItem(r, v - stepOf(r))} className="flex size-11 items-center justify-center rounded-[13px] border border-line-strong bg-field-2 text-ink disabled:opacity-35">
                      <Minus className="size-5" aria-hidden />
                    </motion.button>
                    <div className="text-center">
                      <input
                        inputMode="decimal"
                        dir="ltr"
                        aria-label={pick(r, "name", locale)}
                        value={r.itemId in drafts ? drafts[r.itemId] : on ? String(Math.round((v / f) * 1000) / 1000) : ""}
                        placeholder="0"
                        onBlur={() =>
                          setDrafts((d) => {
                            const next = { ...d };
                            delete next[r.itemId];
                            return next;
                          })
                        }
                        onChange={(e) => {
                          const n = Number(e.target.value.replace(",", "."));
                          setDrafts((d) => ({ ...d, [r.itemId]: e.target.value }));
                          if (e.target.value === "") setItem(r, 0);
                          else if (Number.isFinite(n)) setItem(r, n * f);
                        }}
                        className="tabular w-28 bg-transparent text-center text-[24px] font-bold outline-none placeholder:text-ink-4"
                      />
                      <p className="text-[11px] text-ink-4">{r.baseUnit === "pcs" ? t("u_pcs") : r.baseUnit === "g" ? t("u_kg") : t("u_l")}</p>
                    </div>
                    <motion.button whileTap={{ scale: 0.85 }} type="button" aria-label="+" disabled={v >= r.available} onClick={() => setItem(r, v + stepOf(r))} className="flex size-11 items-center justify-center rounded-[13px] bg-action text-white disabled:opacity-35">
                      <Plus className="size-5" aria-hidden />
                    </motion.button>
                  </div>
                </motion.div>
              );
            })}
          </motion.div>
        )}

        {step === 2 && destSite && (
          <motion.div key="review" initial={{ opacity: 0, x: locale === "ar" ? -20 : 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: locale === "ar" ? 20 : -20 }} transition={spring.sheet} className="flex flex-col gap-3 px-4 pt-1 pb-36 md:px-8">
            <section className="overflow-hidden rounded-[18px] border border-line bg-sheet">
              <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-[15px] font-bold">
                    {pick(site, "name", locale)} <span className="text-ink-4">{locale === "ar" ? "←" : "→"}</span> {pick(destSite, "name", locale)}
                  </p>
                  <p className="text-[12px] text-ink-4">
                    {t("from")} {locName(loc)} · {t("nItems", { n: picked.length })}
                  </p>
                </div>
                <Send className="size-5 shrink-0 text-info rtl:-scale-x-100" aria-hidden />
              </div>
              {picked.map((p, i) => (
                <motion.div key={p.row.itemId} initial={{ opacity: 0, x: locale === "ar" ? 12 : -12 }} animate={{ opacity: 1, x: 0 }} transition={{ ...spring.sheet, delay: i * 0.04 }} className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
                  <span className="min-w-0">
                    <span className="block truncate text-[14px] font-semibold">{pick(p.row, "name", locale)}</span>
                    {p.row.oldest && <span className="block text-[11px] text-ink-4">{t("oldestBatch", { date: shortDate(p.row.oldest, locale) })}</span>}
                  </span>
                  <bdi className="shrink-0 text-[15px] font-bold">{fmtQty(p.qty, p.row.baseUnit, t)}</bdi>
                </motion.div>
              ))}
            </section>
            <DriverFields highlight={driverAsked} />
            {driverAsked && !driverComplete(driver) && <p className="text-[13px] font-semibold text-danger-ink" role="alert">{t("driverMissing")}</p>}
            <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink-2">
              {t("note")}
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className="h-[46px] rounded-control border border-line bg-field px-3 text-[15px] text-ink focus:outline-none" />
            </label>
          </motion.div>
        )}

        {step === 3 && sent && (
          <motion.div key="done" initial={{ opacity: 0, x: -30 }} animate={{ opacity: 1, x: 0 }} transition={spring.sheet} className="flex min-h-[calc(100dvh-150px)] flex-col items-center gap-3.5 px-5 py-8 text-center">
            <div className="flex-1" />
            <DoneCheck size={96} label={<span className="text-[24px]">{t("sentTo", { site: sent.dest })}</span>} />
            <p className="text-[14px] leading-7 text-ink-2">{t("sentHint")}</p>
            <p className="rounded-full bg-info-soft px-3 py-1 text-[13px] font-semibold text-info-ink">
              {t("inTransit")} · {t("nItems", { n: sent.lines })}
            </p>
            {sent.id && (
              <a href={`/slip/${sent.id}?print=1`} target="_blank" rel="noopener" className="flex h-[52px] w-full items-center justify-center gap-2 rounded-full bg-action text-[15px] font-bold text-white" data-action="print-slip">
                <QrCode className="size-5" aria-hidden />
                {t("printSlip")}
              </a>
            )}
            <div className="flex-1" />
            <motion.button whileTap={{ scale: 0.97 }} type="button" onClick={reset} className="h-[52px] w-full rounded-full border border-line-strong bg-raised text-[15px] font-bold">
              {t("newTransfer")}
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>

      {(step === 1 || step === 2) && (
        <div className="fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-20 mx-auto flex max-w-xl gap-2 px-4">
          <motion.button whileTap={{ scale: 0.96 }} type="button" onClick={() => setStep(step === 2 ? 1 : 0)} aria-label={t("back")} className="flex h-[54px] w-[54px] shrink-0 items-center justify-center rounded-full border border-line-strong bg-raised">
            <Back className="size-5" aria-hidden />
          </motion.button>
          {step === 1 ? (
            <motion.button whileTap={{ scale: 0.97 }} type="button" disabled={!picked.length} onClick={() => setStep(2)} className={cn("h-[54px] flex-1 rounded-full text-[15px] font-bold transition-colors", picked.length ? "bg-action text-white" : "bg-chip text-ink-3")} data-action="send-next">
              {t("next")} · {t("nItems", { n: picked.length })}
            </motion.button>
          ) : (
            <motion.button whileTap={{ scale: 0.97 }} type="button" disabled={busy || !picked.length} onClick={send} className="flex h-[54px] flex-1 items-center justify-center gap-2 rounded-full bg-action text-[15px] font-bold text-white disabled:opacity-50" data-action="send-transfer">
              <Send className="size-4 rtl:-scale-x-100" aria-hidden />
              {t("sendNow")}
            </motion.button>
          )}
        </div>
      )}
    </div>
  );
}
