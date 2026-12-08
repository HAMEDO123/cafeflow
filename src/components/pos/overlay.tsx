"use client";

import { X } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { tapPoint } from "@/lib/pop";
import { usePosText } from "./lib/i18n";

type Common = {
  open: boolean;
  onClose: () => void;
  /** Accessible name (also shown as the title unless `hideTitle`). */
  title: string;
  hideTitle?: boolean;
  dismissible?: boolean;
  className?: string;
  children: ReactNode;
  /** Extra header content (end side, before the close button). */
  headerEnd?: ReactNode;
};

/** Esc closes the top-most overlay; focus moves into it and back to the opener on close. */
function useOverlayBehaviour(open: boolean, onClose: () => void, dismissible: boolean) {
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !dismissible) return;
      const all = document.querySelectorAll("[data-pos-overlay]");
      if (all[all.length - 1] === panel.current) {
        e.stopPropagation();
        closeRef.current();
      }
    };
    const id = requestAnimationFrame(() => {
      const target = panel.current?.querySelector<HTMLElement>("[data-autofocus]") ?? panel.current;
      target?.focus({ preventScroll: true });
    });
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("keydown", onKey);
      opener?.focus?.({ preventScroll: true });
    };
  }, [open, dismissible]);
  return panel;
}

function CloseButton({ onClose }: { onClose: () => void }) {
  const { t } = usePosText();
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label={t("close")}
      className="grid size-11 shrink-0 place-items-center rounded-full border border-line-strong text-ink transition-colors hover:bg-control"
    >
      <X className="size-4" strokeWidth={2.4} aria-hidden />
    </button>
  );
}

/** Centered modal that scales in (the prototype's payment modal). */
export function PosModal({ open, onClose, title, hideTitle, dismissible = true, className, children, headerEnd, width = 520 }: Common & { width?: number }) {
  const panel = useOverlayBehaviour(open, onClose, dismissible);
  const titleId = useId();
  // It comes from the button that was pressed. Short and without a bounce: the next tap is already on its way.
  const from = useRef({ x: 0, y: 30 });
  const wasOpen = useRef(false);
  if (open && !wasOpen.current && typeof window !== "undefined") {
    const p = tapPoint();
    from.current = p ? { x: (p.x - window.innerWidth / 2) * 0.35, y: (p.y - window.innerHeight / 2) * 0.35 } : { x: 0, y: 24 };
  }
  wasOpen.current = open;
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center p-4">
          <motion.div
            className="absolute inset-0 bg-black/70 backdrop-blur-[6px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            onClick={() => dismissible && onClose()}
            aria-hidden
          />
          <motion.div
            ref={panel}
            data-pos-overlay
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.72, ...from.current }}
            animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
            exit={{ opacity: 0, scale: 0.72, ...from.current, transition: { duration: 0.14, ease: "easeIn" } }}
            transition={{ type: "spring", stiffness: 700, damping: 46, mass: 0.9, opacity: { duration: 0.12 } }}
            style={{ width: `min(${width}px, 100%)` }}
            className={cn("pop-edge relative flex max-h-[calc(100dvh-32px)] flex-col overflow-hidden rounded-sheet border border-line-2 bg-field outline-none light:bg-sheet", className)}
          >
            <div className={cn("flex items-center gap-3 px-6 pt-5", hideTitle && "absolute inset-x-0 top-0 z-10 justify-end px-4 pt-4")}>
              <h2 id={titleId} className={cn("min-w-0 flex-1 truncate text-lg font-bold", hideTitle && "sr-only")}>
                {title}
              </h2>
              {headerEnd}
              {dismissible && <CloseButton onClose={onClose} />}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-3 pb-6">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

/** Full-height drawer from the start side (right in RTL) - the prototype's incoming drawer. */
export function PosDrawer({ open, onClose, title, className, children, headerEnd, width = 420 }: Common & { width?: number }) {
  const panel = useOverlayBehaviour(open, onClose, true);
  const titleId = useId();
  const { dir } = usePosText();
  const off = dir === "rtl" ? "105%" : "-105%";
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-40">
          <motion.div
            className="absolute inset-0 bg-black/60 backdrop-blur-[4px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
            onClick={onClose}
            aria-hidden
          />
          <motion.div
            ref={panel}
            data-pos-overlay
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            initial={{ x: off }}
            animate={{ x: 0 }}
            exit={{ x: off }}
            transition={{ type: "spring", stiffness: 260, damping: 32 }}
            style={{ width: `min(${width}px, 100%)` }}
            className={cn("absolute inset-y-0 start-0 flex flex-col gap-3.5 border-e border-line-2 bg-sheet p-5 outline-none", className)}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 id={titleId} className="text-lg font-bold">
                {title}
              </h2>
              <div className="flex items-center gap-2">
                {headerEnd}
                <CloseButton onClose={onClose} />
              </div>
            </div>
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

type ConfirmRequest = { title: string; confirmLabel?: string; danger?: boolean; resolve: (ok: boolean) => void };

/** Promise-based confirm in the POS style: `if (await ask({ title })) ...`. Render `node` once. */
export function useConfirm(): { ask: (o: Omit<ConfirmRequest, "resolve">) => Promise<boolean>; node: ReactNode } {
  const [req, setReq] = useState<ConfirmRequest | null>(null);
  const ask = useCallback((o: Omit<ConfirmRequest, "resolve">) => new Promise<boolean>((resolve) => setReq({ ...o, resolve })), []);
  const finish = (ok: boolean) => {
    req?.resolve(ok);
    setReq(null);
  };
  const node = <ConfirmModal req={req} onFinish={finish} />;
  return { ask, node };
}

function ConfirmModal({ req, onFinish }: { req: ConfirmRequest | null; onFinish: (ok: boolean) => void }) {
  const { t } = usePosText();
  return (
    <PosModal open={!!req} onClose={() => onFinish(false)} title={req?.title ?? ""} width={420}>
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={() => onFinish(false)} className="h-12 flex-1 rounded-full border border-line-strong text-sm font-semibold hover:bg-control">
          {t("back")}
        </button>
        <button
          type="button"
          data-autofocus
          onClick={() => onFinish(true)}
          className={cn("h-12 flex-1 rounded-full text-sm font-bold text-white hover:brightness-110", req?.danger ? "bg-danger" : "bg-action")}
        >
          {req?.confirmLabel ?? t("confirm")}
        </button>
      </div>
    </PosModal>
  );
}
