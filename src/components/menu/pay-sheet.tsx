"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { Money } from "@/components/ui/money";
import { menuDict } from "@/i18n/dictionaries/menu";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";

const TIPS = [0, 5, 10, 15] as const;

/** The guest pays the whole bill from the menu, with an optional tip, then goes to the card / Apple Pay page. */
export function PaySheet({ open, due, onClose, onPay }: { open: boolean; due: number; onClose: () => void; onPay: (tip: number) => Promise<void> }) {
  const t = useT(menuDict);
  const [pct, setPct] = useState<number | "other">(0);
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setPct(0);
      setOther("");
      setBusy(false);
    }
  }, [open]);
  const maxTip = Math.min(due, 100_000);
  const typed = Math.round(parseFloat(other.replace(",", ".")) * 1000);
  const tip = pct === "other" ? (Number.isFinite(typed) && typed > 0 ? Math.min(typed, maxTip) : 0) : Math.round((due * pct) / 100 / 10) * 10;
  const pay = async () => {
    setBusy(true);
    try {
      await onPay(tip);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div key="bg" className="fixed inset-0 z-40 bg-black/60" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} aria-hidden />
          <motion.div
            key="sheet"
            role="dialog"
            aria-modal="true"
            aria-label={t("payTitle")}
            className="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-w-[560px] flex-col gap-4 rounded-t-sheet border-t border-line bg-sheet px-5 pt-5 pb-[max(20px,env(safe-area-inset-bottom))] shadow-pop"
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={spring.sheet}
            data-pay-sheet
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[20px] font-bold">{t("payTitle")}</h2>
              <button type="button" onClick={onClose} aria-label={t("close")} className="grid size-10 place-items-center rounded-full bg-control text-ink-2">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </div>

            <div>
              <p className="mb-2 text-[14px] font-semibold text-ink-2">{t("tipTitle")}</p>
              <div className="grid grid-cols-5 gap-2">
                {TIPS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPct(p)}
                    className={cn("h-11 rounded-full border text-[14px] font-bold", pct === p ? "border-season bg-season text-white" : "border-line-2 bg-surface")}
                    data-tip={p}
                  >
                    {p === 0 ? t("tipNone") : `${p}%`}
                  </button>
                ))}
                <button type="button" onClick={() => setPct("other")} className={cn("h-11 rounded-full border text-[13px] font-bold", pct === "other" ? "border-season bg-season text-white" : "border-line-2 bg-surface")} data-tip="other">
                  {t("tipOther")}
                </button>
              </div>
              {pct === "other" && (
                <input
                  autoFocus
                  inputMode="decimal"
                  value={other}
                  onChange={(e) => setOther(e.target.value.replace(/[^0-9.,]/g, ""))}
                  placeholder={t("tipAmountHint")}
                  className="mt-2 h-12 w-full rounded-2xl border border-line-2 bg-field px-4 text-[16px]"
                  dir="ltr"
                  data-tip-input
                />
              )}
            </div>

            <div className="flex flex-col gap-1 rounded-2xl border border-line bg-surface px-4 py-3 text-[14px]">
              <div className="flex justify-between text-ink-2">
                <span>{t("payBillLine")}</span>
                <Money fils={due} />
              </div>
              {tip > 0 && (
                <div className="flex justify-between text-ink-2">
                  <span>{t("tipLine")}</span>
                  <Money fils={tip} />
                </div>
              )}
              <div className="mt-1 flex justify-between text-[18px] font-bold">
                <span>{t("total")}</span>
                <Money fils={due + tip} />
              </div>
            </div>

            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              transition={spring.press}
              disabled={busy}
              onClick={pay}
              className="h-14 rounded-full bg-action text-[16px] font-bold text-white disabled:opacity-60"
              data-pay-go
            >
              {busy ? "…" : t("payWithCard")}
            </motion.button>
            <p className="text-center text-[12px] text-ink-4">{t("paySafe")}</p>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
