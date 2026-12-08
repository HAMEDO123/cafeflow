"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { formatMoney } from "@/lib/money";
import { readDisplay, subscribeDisplay, type DisplayState } from "./lib/customer-display";

type Slide = { image: string; nameAr: string; nameEn: string; price: number };

/** How long "thank you" stays before the screen goes back to the menu pictures. */
const THANKS_MS = 12_000;

/**
 * The customer screen: faces the guest at the counter. Idle, it shows menu pictures; while the
 * cashier rings up an order it shows each item and the total; after payment, thanks (and the change).
 */
export function CustomerDisplay({ slides, branchAr, branchEn }: { slides: Slide[]; branchAr: string; branchEn: string }) {
  const [state, setState] = useState<DisplayState | null>(null);
  const [slide, setSlide] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setState(readDisplay());
    const off = subscribeDisplay(setState);
    // Some browsers drop storage events for a window in the background: look again now and then.
    const poll = window.setInterval(() => setState((cur) => {
      const next = readDisplay();
      return next && (!cur || next.at !== cur.at) ? next : cur;
    }), 2000);
    return () => {
      off();
      window.clearInterval(poll);
    };
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => {
      setSlide((s) => (slides.length ? (s + 1) % slides.length : 0));
      setNow(Date.now());
    }, 6000);
    return () => window.clearInterval(id);
  }, [slides.length]);

  const thanksOver = state?.kind === "paid" && now - state.at > THANKS_MS;
  const view: DisplayState["kind"] = !state || thanksOver ? "idle" : state.kind === "order" && state.lines.length === 0 ? "idle" : state.kind;
  const locale = state?.locale ?? "ar";
  const ar = locale === "ar";
  const money = (fils: number) => formatMoney(fils, locale, 2);

  const goFullscreen = () => void document.documentElement.requestFullscreen?.().catch(() => undefined);

  return (
    <main
      dir={ar ? "rtl" : "ltr"}
      lang={locale}
      className="fixed inset-0 flex select-none flex-col overflow-hidden bg-bg text-ink"
      onDoubleClick={goFullscreen}
      data-customer-display={view}
    >
      <header className="flex items-center justify-between gap-4 px-8 pt-6 pb-4">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/cafeflow-icon-512.png" alt="" className="size-12 rounded-xl" />
          <div>
            <p className="text-xl font-bold">CafeFlow</p>
            <p className="text-sm text-ink-3">{ar ? branchAr : branchEn}</p>
          </div>
        </div>
        {!state && (
          <button type="button" onClick={goFullscreen} className="rounded-full border border-line px-4 py-2 text-sm text-ink-3">
            {ar ? "ملء الشاشة" : "Full screen"}
          </button>
        )}
      </header>

      <AnimatePresence mode="wait">
        {view === "idle" && (
          <motion.section key="idle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="relative flex flex-1 items-center justify-center overflow-hidden">
            {slides.length > 0 ? (
              <AnimatePresence mode="popLayout">
                <motion.figure
                  key={slide}
                  initial={{ opacity: 0, scale: 1.04 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.9 }}
                  className="flex h-full w-full flex-col items-center justify-center gap-6 px-8 pb-10"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={slides[slide]!.image} alt="" className="max-h-[62vh] max-w-[80vw] rounded-3xl object-contain" />
                  <figcaption className="text-center">
                    <p className="text-[clamp(28px,4vw,52px)] font-bold">{ar ? slides[slide]!.nameAr : slides[slide]!.nameEn}</p>
                    <p className="mt-1 text-[clamp(20px,2.4vw,32px)] text-ink-3 tabular">{money(slides[slide]!.price)}</p>
                  </figcaption>
                </motion.figure>
              </AnimatePresence>
            ) : (
              <p className="text-5xl font-bold">{ar ? "أهلاً وسهلاً" : "Welcome"}</p>
            )}
          </motion.section>
        )}

        {view === "order" && state?.kind === "order" && (
          <motion.section key="order" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="grid min-h-0 flex-1 grid-cols-1 gap-6 px-8 pb-8 lg:grid-cols-[1fr_minmax(320px,38%)]">
            <ul className="no-scrollbar flex min-h-0 flex-col gap-2 overflow-y-auto" data-display-lines>
              <AnimatePresence initial={false}>
                {state.lines.map((l) => (
                  <motion.li key={l.key} layout initial={{ opacity: 0, x: ar ? 30 : -30 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} className="flex items-center gap-4 rounded-2xl bg-panel px-5 py-4">
                    <span className="grid size-11 shrink-0 place-items-center rounded-full bg-control text-lg font-bold tabular">{l.qty}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-2xl font-bold">{ar ? l.nameAr : l.nameEn}</span>
                      {(ar ? l.metaAr : l.metaEn).length > 0 && <span className="block truncate text-base text-ink-3">{(ar ? l.metaAr : l.metaEn).join(" · ")}</span>}
                    </span>
                    <span className="text-2xl font-semibold tabular">{money(l.total)}</span>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
            <aside className="flex flex-col justify-end gap-3 rounded-3xl bg-panel p-6">
              {state.discount > 0 && (
                <>
                  <Row label={ar ? "المجموع قبل الخصم" : "Subtotal"} value={money(state.subtotal)} />
                  <Row label={ar ? "الخصم" : "Discount"} value={`−${money(state.discount)}`} accent />
                </>
              )}
              <Row label={ar ? `منها ضريبة ${state.taxRate}%` : `Incl. ${state.taxRate}% tax`} value={money(state.tax)} />
              {state.paid > 0 && <Row label={ar ? "مدفوع" : "Paid"} value={money(state.paid)} />}
              <div className="mt-2 flex items-end justify-between gap-4 border-t border-line pt-4">
                <span className="text-2xl font-bold">{state.paid > 0 ? (ar ? "الباقي" : "To pay") : ar ? "المجموع" : "Total"}</span>
                <motion.span key={state.due} initial={{ scale: 1.06 }} animate={{ scale: 1 }} className="text-[clamp(40px,5vw,72px)] leading-none font-black tabular" data-display-total>
                  {money(state.paid > 0 ? state.due : state.total)}
                </motion.span>
              </div>
            </aside>
          </motion.section>
        )}

        {view === "paid" && state?.kind === "paid" && (
          <motion.section key="paid" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} className="flex flex-1 flex-col items-center justify-center gap-5 px-8 pb-10 text-center" data-display-paid>
            <span className="grid size-28 place-items-center rounded-full bg-action-soft text-success-ink">
              <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden>
                <path d="m5 12 5 5L20 7" />
              </svg>
            </span>
            <p className="text-[clamp(40px,6vw,80px)] font-black">{ar ? "شكراً لزيارتكم" : "Thank you!"}</p>
            <p className="text-3xl text-ink-3 tabular">{money(state.total)}</p>
            {state.change > 0 && (
              <p className="rounded-2xl bg-panel px-6 py-3 text-3xl font-bold tabular">
                {ar ? "الباقي إلك" : "Your change"}: {money(state.change)}
              </p>
            )}
          </motion.section>
        )}
      </AnimatePresence>
    </main>
  );
}

function Row({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-4 text-xl ${accent ? "text-season-ink" : "text-ink-2"}`}>
      <span>{label}</span>
      <span className="tabular">{value}</span>
    </div>
  );
}
