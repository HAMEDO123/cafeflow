"use client";

import { Minus, Plus } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { timeAgo } from "@/components/inventory/format";
import { useToast } from "@/components/ui";
import { invDict } from "@/i18n/dictionaries/inventory";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";

export type TempFridge = {
  id: number;
  nameAr: string;
  nameEn: string;
  tempMin: number | null;
  tempMax: number | null;
  last: { temp: number; at: string; outOfRange: boolean } | null;
  /** "missing": no reading for 12 hours. */
  state: string;
  alert: { id: number } | null;
};

export const fmtT = (n: number) => `⁦${n.toFixed(1)}°⁩`;
const rangeOf = (min: number | null, max: number | null) => `⁦${min}° – ${max}°⁩`;

/** A fridge needs someone: it's out of range, or nobody has read it for 12 hours. */
export const needsReading = (f: TempFridge) => !!f.alert || f.state === "missing";

/**
 * Pick a fridge, type what the thermometer shows, log it. Used by the stock app and the barista screen.
 * `save` returns null when the call failed (it shows its own error).
 */
export function TempLogger({ fridges, busy, save }: { fridges: TempFridge[]; busy: boolean; save: (locationId: number, temp: number) => Promise<{ outOfRange: boolean } | null | undefined> }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const toast = useToast();
  const [sel, setSel] = useState<number | null>(() => (fridges.find(needsReading) ?? fridges[0])?.id ?? null);
  const [v, setV] = useState("");
  // Until one is picked (or if it's gone): the first that needs a reading.
  const f = fridges.find((x) => x.id === sel) ?? fridges.find(needsReading) ?? fridges[0];
  const n = Number(v.replace(",", "."));
  const has = v.trim() !== "" && Number.isFinite(n);
  const ok = has && f ? n >= Number(f.tempMin) && n <= Number(f.tempMax) : null;
  const bump = (d: number) => setV((x) => String(Math.round(((x.trim() === "" ? (f ? (Number(f.tempMin) + Number(f.tempMax)) / 2 : 0) : Number(x.replace(",", ".")) || 0) + d) * 10) / 10));
  const submit = async () => {
    if (!f) return;
    const out = await save(f.id, n);
    if (out) {
      toast[out.outOfRange ? "error" : "success"](out.outOfRange ? t("loggedAlert") : t("logged"));
      setV("");
      const idx = fridges.findIndex((x) => x.id === f.id);
      setSel(fridges[(idx + 1) % fridges.length]?.id ?? f.id);
    }
  };
  if (!fridges.length) return <p className="py-8 text-center text-ink-3">{t("noReadings")}</p>;
  return (
    <div className="flex flex-col gap-4" data-temp-logger>
      <div className="grid grid-cols-2 gap-2.5">
        {fridges.map((x) => {
          const bad = !!x.alert;
          const due = !bad && x.state === "missing";
          return (
            <motion.button whileTap={{ scale: 0.97 }} key={x.id} type="button" aria-pressed={f?.id === x.id} onClick={() => setSel(x.id)} className={cn("relative flex flex-col items-start gap-1 overflow-hidden rounded-[16px] border p-3 text-start", f?.id === x.id ? "border-season bg-surface" : bad ? "border-danger/50 bg-danger-surface" : due ? "border-warning/60 bg-sheet" : "border-line bg-sheet")} data-fridge={x.id} data-due={due || bad ? "1" : "0"}>
              {bad && <span className="inv-glow pointer-events-none absolute inset-0 rounded-[16px] border-2 border-danger" aria-hidden />}
              <span className="text-[13px] font-bold">{pick(x, "name", locale)}</span>
              <span className={cn("tabular text-[22px] font-bold", x.last?.outOfRange ? "text-danger-ink" : "text-ink")}>{x.last ? fmtT(x.last.temp) : "—"}</span>
              <span className={cn("text-[11px]", due ? "font-semibold text-warning" : "text-ink-4")} suppressHydrationWarning>{due ? t("readingDue") : x.last ? timeAgo(x.last.at, t, locale) : t("noReadings")}</span>
            </motion.button>
          );
        })}
      </div>
      {f && (
        <section className="flex flex-col items-center gap-3 rounded-[20px] border border-line bg-sheet p-5">
          <p className="text-[15px] font-bold">{t("readingFor", { name: pick(f, "name", locale) })}</p>
          <p className="text-[12px] text-ink-3">{t("allowed", { range: rangeOf(f.tempMin, f.tempMax) })}</p>
          <div className="flex items-center gap-3" dir="ltr">
            <motion.button whileTap={{ scale: 0.85 }} type="button" aria-label="−0.1" onClick={() => bump(-0.1)} className="flex size-12 items-center justify-center rounded-[14px] border border-line-strong bg-field-2">
              <Minus className="size-5" aria-hidden />
            </motion.button>
            <input aria-label={t("readingFor", { name: pick(f, "name", locale) })} inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} placeholder="0.0" className={cn("tabular h-24 w-40 rounded-tile border-2 bg-field text-center text-[52px] font-bold outline-none transition-colors", ok === null ? "border-line" : ok ? "border-action text-success-ink" : "border-danger text-danger-ink")} data-temp-input />
            <motion.button whileTap={{ scale: 0.85 }} type="button" aria-label="+0.1" onClick={() => bump(0.1)} className="flex size-12 items-center justify-center rounded-[14px] border border-line-strong bg-field-2">
              <Plus className="size-5" aria-hidden />
            </motion.button>
          </div>
          <div className="h-8">
            <AnimatePresence mode="wait">
              {ok !== null && (
                <motion.p key={String(ok)} initial={{ opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={spring.pop} className={cn("rounded-full px-3.5 py-1 text-[14px] font-bold", ok ? "bg-action-soft text-success-ink" : "bg-danger-soft text-danger-ink")}>
                  {ok ? t("inRange") : t("outOfRange")}
                </motion.p>
              )}
            </AnimatePresence>
          </div>
          <motion.button whileTap={{ scale: 0.97 }} type="button" disabled={busy || !has} onClick={submit} className="h-[52px] w-full rounded-full bg-action text-[15px] font-bold text-white disabled:opacity-40" data-action="log-temp">
            {t("logIt")}
          </motion.button>
        </section>
      )}
    </div>
  );
}
