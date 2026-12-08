"use client";

import { X } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { commonDict } from "@/i18n/dictionaries/common";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/cn";

export type ToastTone = "success" | "error" | "info";
type ToastItem = { id: number; tone: ToastTone; title: ReactNode; description?: ReactNode; duration: number };
type ToastInput = { title: ReactNode; description?: ReactNode; duration?: number };

type ToastApi = {
  show: (tone: ToastTone, input: ToastInput | string) => number;
  success: (input: ToastInput | string) => number;
  error: (input: ToastInput | string) => number;
  info: (input: ToastInput | string) => number;
  dismiss: (id: number) => void;
};

const ToastContext = createContext<ToastApi | null>(null);
const SHOWN = 3;

/** Mounted once in the root layout. Use `const toast = useToast(); toast.success("Saved")`. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const layer = useRef<HTMLDivElement>(null);

  const dismiss = useCallback((id: number) => setItems((list) => list.filter((i) => i.id !== id)), []);

  const show = useCallback((tone: ToastTone, input: ToastInput | string) => {
    const data = typeof input === "string" ? { title: input } : input;
    const id = ++seq.current;
    const duration = data.duration ?? (tone === "error" ? 6000 : 3500);
    setItems((list) => [...list.slice(-(SHOWN - 1)), { id, tone, duration, ...data }]);
    return id;
  }, []);

  const api = useMemo<ToastApi>(() => ({ show, success: (i) => show("success", i), error: (i) => show("error", i), info: (i) => show("info", i), dismiss }), [show, dismiss]);

  // Above everything, open dialogs included: the layer is raised again for each new message.
  const newest = items[items.length - 1]?.id ?? 0;
  useLayoutEffect(() => {
    const el = layer.current;
    if (!el || !newest || typeof el.showPopover !== "function") return;
    try {
      if (el.matches(":popover-open")) el.hidePopover();
      el.showPopover();
    } catch {
      /* shown in the page instead */
    }
  }, [newest]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        ref={layer}
        popover="manual"
        aria-live="polite"
        aria-relevant="additions"
        className="pointer-events-none fixed inset-x-0 top-0 z-[1000] m-0 flex h-auto w-full max-w-none flex-col items-center gap-2 overflow-visible border-0 bg-transparent p-3 pt-[max(12px,env(safe-area-inset-top))]"
      >
        <AnimatePresence mode="popLayout">
          {items.map((item) => (
            <Island key={item.id} item={item} onDone={() => dismiss(item.id)} />
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

const RING: Record<ToastTone, string> = { success: "var(--color-action)", error: "var(--color-danger)", info: "var(--color-season)" };

/** One message: lands as a dot, opens to show its text, and closes back into a dot. Swipe it away. */
function Island({ item, onDone }: { item: ToastItem; onDone: () => void }) {
  const t = useT(commonDict);
  const [open, setOpen] = useState(false);
  const [held, setHeld] = useState(false);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const id = setTimeout(() => setOpen(true), 170);
    return () => clearTimeout(id);
  }, []);
  // The clock stops while someone is reading (pointer over it).
  const left = useRef(item.duration);
  useEffect(() => {
    if (item.duration <= 0 || held) return;
    const from = Date.now();
    const id = setTimeout(() => done.current(), left.current);
    return () => {
      clearTimeout(id);
      left.current -= Date.now() - from;
    };
  }, [held, item.duration]);

  return (
    <motion.div
      layout
      role={item.tone === "error" ? "alert" : "status"}
      data-toast={item.tone}
      initial={{ opacity: 0, y: -46, scale: 0.4 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -30, scale: 0.5, transition: { duration: 0.22 } }}
      transition={{ type: "spring", stiffness: 420, damping: 27 }}
      drag="x"
      dragSnapToOrigin
      dragElastic={0.6}
      onDragEnd={(_, i) => (Math.abs(i.offset.x) > 110 || Math.abs(i.velocity.x) > 650) && onDone()}
      onHoverStart={() => setHeld(true)}
      onHoverEnd={() => setHeld(false)}
      whileTap={{ scale: 0.97 }}
      style={{ borderRadius: 28 }}
      className="pointer-events-auto flex max-w-[min(440px,calc(100vw-24px))] cursor-grab items-center overflow-hidden border border-line-strong bg-sheet/85 text-ink shadow-pop backdrop-blur-2xl backdrop-saturate-150 active:cursor-grabbing"
    >
      <motion.span layout="position" className="relative grid size-[54px] shrink-0 place-items-center">
        <svg className="absolute inset-[5px] -rotate-90" viewBox="0 0 44 44" aria-hidden>
          <circle cx="22" cy="22" r="20" fill="none" stroke="var(--color-line-2)" strokeWidth="2.5" />
          {item.duration > 0 && (
            <motion.circle cx="22" cy="22" r="20" fill="none" stroke={RING[item.tone]} strokeWidth="2.5" strokeLinecap="round" initial={{ pathLength: 1 }} animate={{ pathLength: held ? 1 : 0 }} transition={{ duration: held ? 0.3 : item.duration / 1000, ease: "linear" }} />
          )}
        </svg>
        <ToneIcon tone={item.tone} />
      </motion.span>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ width: 0, opacity: 0 }} animate={{ width: "auto", opacity: 1 }} transition={{ width: { type: "spring", stiffness: 300, damping: 30 }, opacity: { delay: 0.1 } }} className="flex min-w-0 items-center overflow-hidden">
            <div className="min-w-0 py-2.5">
              <p className="text-[15px] leading-snug font-semibold text-balance">{item.title}</p>
              {item.description && <p className="mt-0.5 text-[13px] text-ink-2">{item.description}</p>}
            </div>
            <button type="button" onClick={onDone} aria-label={t("dismiss")} className="mx-1.5 grid size-9 shrink-0 place-items-center rounded-full text-ink-3 hover:bg-control hover:text-ink">
              <X className="size-4" aria-hidden />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function ToneIcon({ tone }: { tone: ToastTone }) {
  const line = { initial: { pathLength: 0 }, animate: { pathLength: 1 }, transition: { duration: 0.42, delay: 0.18, ease: "easeOut" as const } };
  return (
    <motion.svg
      width="26"
      height="26"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("relative", tone === "success" ? "text-success-ink" : tone === "error" ? "text-danger-ink" : "text-season-ink")}
      animate={tone === "error" ? { x: [0, -5, 5, -4, 4, 0] } : tone === "info" ? { rotate: [0, -16, 14, -8, 0] } : { scale: [0.6, 1.18, 1] }}
      transition={{ duration: 0.6, delay: 0.2 }}
      aria-hidden
    >
      {tone === "success" && <motion.path d="M5 12.5l4.5 4.5L19 7.5" {...line} />}
      {tone === "error" && <motion.path d="M12 6.5v6.5M12 17.2v.1" {...line} />}
      {tone === "info" && (
        <>
          <motion.path d="M6.5 9.5a5.5 5.5 0 0 1 11 0c0 5.5 2.5 6.5 2.5 6.5H4s2.5-1 2.5-6.5" {...line} />
          <motion.path d="M10.4 19.2a1.9 1.9 0 0 0 3.2 0" {...line} />
        </>
      )}
    </motion.svg>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}
