"use client";

import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { menuDict } from "@/i18n/dictionaries/menu";
import { useT } from "@/i18n/client";
import { spring } from "@/lib/motion";
import { useBackClose } from "./use-back-close";

const KEY = "cafeflow-guest-name";
const SKIP_KEY = "cafeflow-guest-name-skip";
/** Said "no name": don't ask again for this long. */
const SKIP_HOURS = 12;
const MAX = 40;

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
};

/**
 * The guest's name on this phone (optional): sent with the order, so staff can call them by it.
 * `ask` is true when the popup should open by itself (no name yet, and they didn't skip lately).
 */
export function useGuestName(): { name: string; save: (v: string) => void; skip: () => void; ask: boolean } {
  const [name, setName] = useState("");
  const [ask, setAsk] = useState(false);
  useEffect(() => {
    const saved = read(KEY) ?? "";
    setName(saved);
    const skipped = Number(read(SKIP_KEY) ?? 0);
    setAsk(!saved && Date.now() - skipped > SKIP_HOURS * 3600_000);
  }, []);
  const save = useCallback((v: string) => {
    const clean = v.replace(/\s+/g, " ").trim().slice(0, MAX);
    setName(clean);
    setAsk(false);
    write(KEY, clean || null);
    if (!clean) write(SKIP_KEY, String(Date.now()));
  }, []);
  const skip = useCallback(() => {
    setAsk(false);
    write(SKIP_KEY, String(Date.now()));
  }, []);
  return { name, save, skip, ask };
}

/** Under the title: "Ordering as Sara · change", or a small "add your name". */
export function GuestNameLine({ name, onEdit }: { name: string; onEdit: () => void }) {
  const t = useT(menuDict);
  return (
    <div className="mt-2 flex min-h-9 items-center gap-1.5" data-guest-hello={name || undefined}>
      <button type="button" onClick={onEdit} className="min-h-9 rounded-full px-1.5 text-[13px] font-bold text-season-ink underline-offset-4 hover:underline" data-action="edit-name">
        {name ? `✎ ${t("nameChangeIt")}` : `👋 ${t("nameAdd")}`}
      </button>
    </div>
  );
}

/** The popup: a warm hello and "what's your name?" — optional, one tap to skip. */
export function GuestNamePopup({ open, name, onSave, onSkip }: { open: boolean; name: string; onSave: (v: string) => void; onSkip: () => void }) {
  const t = useT(menuDict);
  const [draft, setDraft] = useState(name);
  const input = useRef<HTMLInputElement>(null);
  useBackClose(open, onSkip, "guest-name");
  useEffect(() => {
    if (!open) return;
    setDraft(name);
    const id = setTimeout(() => input.current?.focus(), 350);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onSkip();
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(id);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, name, onSkip]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div key="name" className="fixed inset-0 z-[70] flex items-end justify-center p-4 sm:items-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <button type="button" aria-label={t("close")} onClick={onSkip} className="absolute inset-0 bg-black/55 backdrop-blur-[2px]" />
          <motion.form
            role="dialog"
            aria-modal="true"
            aria-labelledby="guest-name-title"
            initial={{ y: 60, scale: 0.94, opacity: 0 }}
            animate={{ y: 0, scale: 1, opacity: 1 }}
            exit={{ y: 40, scale: 0.96, opacity: 0 }}
            transition={spring.pop}
            onSubmit={(e) => {
              e.preventDefault();
              onSave(draft);
            }}
            className="relative w-full max-w-[400px] rounded-[28px] border border-line bg-sheet px-5 pt-6 pb-[max(20px,env(safe-area-inset-bottom))] text-center shadow-pop"
            data-name-popup
          >
            <motion.div
              className="mx-auto grid size-[72px] place-items-center rounded-full bg-season-soft text-[38px]"
              initial={{ scale: 0, rotate: -30 }}
              animate={{ scale: 1, rotate: [0, 20, -10, 16, 0] }}
              transition={{ scale: { ...spring.pop, delay: 0.1 }, rotate: { duration: 1.1, delay: 0.35 } }}
              aria-hidden
            >
              👋
            </motion.div>
            <h2 id="guest-name-title" className="mt-4 text-[22px] font-bold">
              {t("nameHello")}
            </h2>
            <p className="mt-1 text-[14px] text-ink-2">{t("nameWhy")}</p>
            <label htmlFor="guest-name" className="sr-only">
              {t("nameLabel")}
            </label>
            <input
              ref={input}
              id="guest-name"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={MAX}
              autoComplete="given-name"
              enterKeyHint="done"
              placeholder={t("nameLabel")}
              className="mt-5 h-14 w-full rounded-2xl border border-line-2 bg-input px-4 text-center text-[18px] font-semibold text-ink placeholder:font-normal placeholder:text-ink-3 focus:border-season focus:outline-none"
            />
            <motion.button
              type="submit"
              disabled={!draft.trim()}
              whileTap={{ scale: 0.97 }}
              transition={spring.press}
              className="mt-3 h-14 w-full rounded-full bg-action text-[17px] font-bold text-white shadow-[0_10px_30px_rgba(14,122,67,.3)] transition-opacity disabled:opacity-45"
              data-action="save-name"
            >
              {t("nameSave")}
            </motion.button>
            <button type="button" onClick={onSkip} className="mt-1.5 min-h-11 w-full text-[14px] font-semibold text-ink-3 hover:text-ink" data-action="skip-name">
              {t("nameSkip")}
            </button>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
