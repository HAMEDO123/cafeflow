"use client";

import { AnimatePresence, motion } from "motion/react";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

type Tone = "success" | "error";
type Item = { id: number; text: string; tone: Tone };
type Api = { show: (text: string, tone?: Tone) => void };

const Ctx = createContext<Api | null>(null);

/** The Playful prototype's white toast that slides down from the top ("الويتر جاي لعندك هلأ"). */
export function WhiteToastProvider({ children }: { children: ReactNode }) {
  const [item, setItem] = useState<Item | null>(null);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const show = useCallback((text: string, tone: Tone = "success") => {
    const id = ++seq.current;
    setItem({ id, text, tone });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setItem((cur) => (cur?.id === id ? null : cur)), 2600);
  }, []);

  const api = useMemo(() => ({ show }), [show]);

  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-[90] flex justify-center px-4 pt-[max(12px,env(safe-area-inset-top))]" aria-live="polite">
        <AnimatePresence>
          {item && (
            <motion.div
              key={item.id}
              role={item.tone === "error" ? "alert" : "status"}
              initial={{ y: "-130%" }}
              animate={{ y: 0 }}
              exit={{ y: "-130%" }}
              transition={{ type: "spring", stiffness: 420, damping: 30 }}
              className="pointer-events-auto flex w-full max-w-md items-center gap-2.5 rounded-2xl bg-invert px-3.5 py-3 text-[14px] font-semibold text-invert-ink shadow-pop"
              onClick={() => setItem(null)}
            >
              <span className={`grid size-7 shrink-0 place-items-center rounded-full text-white ${item.tone === "error" ? "bg-danger" : "bg-action"}`}>
                {item.tone === "error" ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden>
                    <path d="M12 7v6M12 17h.01" />
                  </svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                )}
              </span>
              {item.text}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  );
}

export function useWhiteToast(): Api {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useWhiteToast must be used inside <WhiteToastProvider>");
  return ctx;
}
