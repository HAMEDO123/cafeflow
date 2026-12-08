"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { menuDict } from "@/i18n/dictionaries/menu";
import { useT } from "@/i18n/client";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { isLow, type FeedbackIssue, type FeedbackPraise } from "@/lib/feedback";
import { Clock3, Coffee, Heart, Phone, Smile, TriangleAlert, Users, Zap, type LucideIcon } from "@/components/ui/icons";
import { spring } from "@/lib/motion";
import { useBackClose, useScrollLock } from "./use-back-close";

const LAST_KEY = "cafeflow-rate";
/** After this the menu stops offering to rate the last order. */
const LAST_HOURS = 8;

type Last = { code: string; at: number; rated?: boolean };

const readLast = (): Last | null => {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_KEY) ?? "null") as Last | null;
    return v && typeof v.code === "string" ? v : null;
  } catch {
    return null;
  }
};
const writeLast = (v: Last) => {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify(v));
  } catch {
    /* private mode */
  }
};

/** The tracking page remembers the order, so the guest can still rate it after the table is cleared. */
export function rememberForRating(code: string, rated: boolean) {
  const last = readLast();
  if (last?.code === code && (last.rated || !rated)) return;
  writeLast({ code, at: last?.code === code ? last.at : Date.now(), rated });
}
const markRated = (code: string) => {
  const last = readLast();
  if (last?.code === code) writeLast({ ...last, rated: true });
};

// --- stars --------------------------------------------------------------------

function Stars({ value, onPick, size = 40, label }: { value: number; onPick?: (n: number) => void; size?: number; label: string }) {
  return (
    <div className="flex items-center justify-center gap-1.5" role="radiogroup" aria-label={label} dir="ltr">
      {[1, 2, 3, 4, 5].map((n) => {
        const on = n <= value;
        return (
          <motion.button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            aria-label={String(n)}
            data-star={n}
            disabled={!onPick}
            onClick={() => onPick?.(n)}
            whileTap={{ scale: 0.8 }}
            animate={on ? { scale: [1, 1.25, 1] } : { scale: 1 }}
            transition={{ duration: 0.3, delay: on ? (n - 1) * 0.04 : 0 }}
            className="grid place-items-center disabled:cursor-default"
            style={{ width: size + 8, height: size + 8 }}
          >
            <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
              <path
                d="M12 2.8l2.8 5.7 6.3.9-4.6 4.4 1.1 6.2L12 17l-5.6 3 1.1-6.2L2.9 9.4l6.3-.9z"
                className={cn("transition-colors duration-200", on ? "fill-[#f5b301] stroke-[#e0a100]" : "fill-transparent stroke-ink-3")}
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
            </svg>
          </motion.button>
        );
      })}
    </div>
  );
}

// --- the form -------------------------------------------------------------------

/** What a guest picks, as big cards. 1-3 stars: what went wrong; 4-5: what they liked. */
const ISSUE_CARDS: { key: FeedbackIssue; icon: LucideIcon }[] = [
  { key: "slow", icon: Clock3 },
  { key: "wrong", icon: TriangleAlert },
  { key: "taste", icon: Coffee },
  { key: "staff", icon: Users },
];
const PRAISE_CARDS: { key: FeedbackPraise; icon: LucideIcon }[] = [
  { key: "fast", icon: Zap },
  { key: "taste", icon: Coffee },
  { key: "staff", icon: Smile },
  { key: "place", icon: Heart },
];

/** One screen: stars, big cards for what happened, a comment, send. */
function RateForm({ code, initial, onDone }: { code: string; initial: number; onDone: (rating: number) => void }) {
  const t = useT(menuDict);
  const [rating, setRating] = useState(initial);
  const [issues, setIssues] = useState<FeedbackIssue[]>([]);
  const [praise, setPraise] = useState<FeedbackPraise[]>([]);
  const [comment, setComment] = useState("");
  const [askCall, setAskCall] = useState(false);
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const high = rating >= 4;
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const send = async () => {
    if (!rating) return setError(t("rateTap"));
    setBusy(true);
    setError(null);
    try {
      await api(`/api/feedback/${encodeURIComponent(code)}`, {
        method: "POST",
        body: { rating, issues: high ? [] : issues, praise: high ? praise : [], comment: comment.trim() || null, phone: !high && askCall && phone.trim() ? phone.trim() : null, callback: !high && askCall && !!phone.trim() },
      });
      markRated(code);
      onDone(rating);
    } catch (e) {
      const c = (e as { code?: string }).code;
      if (c === "already_rated") {
        markRated(code);
        onDone(rating);
      } else setError(t(c === "invalid_input" ? "rateBadPhone" : "rateError"));
    } finally {
      setBusy(false);
    }
  };

  const cards = high ? PRAISE_CARDS : ISSUE_CARDS;
  const picked = (k: string) => (high ? praise.includes(k as FeedbackPraise) : issues.includes(k as FeedbackIssue));

  return (
    <div className="flex flex-col gap-4" data-rate-form>
      <h2 className="text-center text-[20px] font-bold">{t("rateTitle")}</h2>
      <div className="text-center">
        <Stars value={rating} onPick={setRating} size={44} label={t("rateStars")} />
        <AnimatePresence mode="wait">
          <motion.p key={rating} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-1 min-h-6 text-[14px] font-semibold text-ink-2">
            {rating ? t(`rate_${rating}` as "rate_1") : t("rateTap")}
          </motion.p>
        </AnimatePresence>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={high ? "high" : "low"} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={spring.press} className="flex flex-col gap-2.5">
          {cards.map(({ key, icon: Icon }) => {
            const on = picked(key);
            return (
              <motion.button
                key={key}
                type="button"
                aria-pressed={on}
                {...(high ? { "data-praise": key } : { "data-issue": key })}
                onClick={() => (high ? setPraise((l) => toggle(l, key as FeedbackPraise)) : setIssues((l) => toggle(l, key as FeedbackIssue)))}
                whileTap={{ scale: 0.97 }}
                transition={spring.press}
                className={cn(
                  "flex min-h-[88px] flex-col items-center justify-center gap-2 rounded-2xl border px-4 py-4 text-center transition-colors",
                  on ? (high ? "border-action bg-action-soft text-success-ink" : "border-season bg-season-soft text-season-ink") : "border-line-2 bg-surface text-ink-2",
                )}
              >
                <Icon className="size-6" aria-hidden />
                <span className="text-[16px] font-bold">{t(high ? (`ratePraise_${key}` as "ratePraise_taste") : (`rateIssue_${key}` as "rateIssue_taste"))}</span>
              </motion.button>
            );
          })}
        </motion.div>
      </AnimatePresence>

      <textarea
        id="rate-comment"
        rows={3}
        maxLength={500}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder={t("rateComment")}
        className="w-full resize-none rounded-2xl border border-line-2 bg-surface px-4 py-3.5 text-[16px] text-ink placeholder:text-ink-3 focus:border-line-strong focus:outline-none"
      />

      {rating > 0 && !high && (
        <div className="-mt-1">
          {!askCall ? (
            <button type="button" onClick={() => setAskCall(true)} className="flex min-h-11 items-center gap-2 px-1 text-[14px] font-semibold text-season-ink" data-action="ask-call">
              <Phone className="size-4" aria-hidden />
              {t("ratePhone")}
            </button>
          ) : (
            <input
              id="rate-phone"
              type="tel"
              inputMode="tel"
              dir="ltr"
              maxLength={20}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder={t("ratePhonePlaceholder")}
              autoFocus
              className="h-12 w-full rounded-2xl border border-line-2 bg-surface px-4 text-[16px] text-ink placeholder:text-ink-3 focus:border-line-strong focus:outline-none"
            />
          )}
        </div>
      )}

      {error && (
        <p className="text-center text-[13px] font-semibold text-danger-ink" role="alert">
          {error}
        </p>
      )}
      <motion.button
        type="button"
        onClick={send}
        disabled={busy}
        whileTap={{ scale: 0.97 }}
        transition={spring.press}
        data-action="send-rating"
        className={cn("h-14 rounded-full text-[17px] font-bold text-white transition-colors disabled:opacity-60", rating ? "bg-action shadow-[0_10px_30px_rgba(14,122,67,.3)]" : "bg-action/45")}
      >
        {busy ? t("sending") : t("rateSend")}
      </motion.button>
    </div>
  );
}

function Thanks({ rating }: { rating: number }) {
  const t = useT(menuDict);
  return (
    <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={spring.pop} className="py-6 text-center" data-rate-thanks>
      <motion.div initial={{ rotate: -20, scale: 0 }} animate={{ rotate: 0, scale: 1 }} transition={{ ...spring.pop, delay: 0.1 }} className="mx-auto grid size-20 place-items-center rounded-full bg-action-soft text-[40px]" aria-hidden>
        {isLow(rating) ? "🙏" : "💛"}
      </motion.div>
      <p className="mt-4 text-[20px] font-bold">{t("rateThanks")}</p>
      <p className="mt-1 text-[14px] text-ink-2">{t(isLow(rating) ? "rateThanksLow" : "rateThanksHigh")}</p>
    </motion.div>
  );
}

// --- sheet, card, reminder, page ----------------------------------------------

function RateSheet({ open, code, initial, onClose, onDone }: { open: boolean; code: string; initial: number; onClose: () => void; onDone: () => void }) {
  const t = useT(menuDict);
  const [done, setDone] = useState<number | null>(null);
  useBackClose(open, onClose, "rate");
  useScrollLock(open);
  useEffect(() => {
    if (!done) return;
    const id = setTimeout(() => (onDone(), onClose()), 2200);
    return () => clearTimeout(id);
  }, [done, onDone, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div key="rate" role="dialog" aria-modal="true" aria-label={t("rateTitle")} className="fixed inset-0 z-[60] flex flex-col bg-sheet" initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }} transition={spring.sheet}>
          <header className="flex items-center justify-end px-4 pt-3">
            <button type="button" onClick={onClose} aria-label={t("close")} className="grid size-11 place-items-center rounded-full bg-control text-[18px]">
              ✕
            </button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-6">
            <div className="mx-auto max-w-[560px]">{done ? <Thanks rating={done} /> : <RateForm code={code} initial={initial} onDone={setDone} />}</div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** On the tracking page, once the order is made: the form itself, right there. */
export function RateCard({ code, rated }: { code: string; rated: boolean }) {
  const t = useT(menuDict);
  const [done, setDone] = useState<number | null>(null);
  useEffect(() => rememberForRating(code, rated), [code, rated]);
  if (rated && !done)
    return (
      <p className="rounded-2xl border border-line bg-field px-4 py-3 text-center text-[14px] font-semibold text-ink-2" data-rated>
        {t("rateDone")}
      </p>
    );
  return (
    <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring.press} className="rounded-3xl border border-line bg-field px-4 py-5" data-rate-card>
      {done ? <Thanks rating={done} /> : <RateForm code={code} initial={0} onDone={setDone} />}
    </motion.section>
  );
}

/** On the menu: the last order wasn't rated (the table was cleared, the car drove off). */
export function RateLastReminder() {
  const t = useT(menuDict);
  const [last, setLast] = useState<Last | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const l = readLast();
    if (l && !l.rated && Date.now() - l.at < LAST_HOURS * 3600_000) setLast(l);
  }, []);
  if (!last) return null;
  const dismiss = () => {
    writeLast({ ...last, rated: true });
    setLast(null);
  };
  return (
    <>
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.press, delay: 0.8 }} className="fixed inset-x-3 bottom-[max(88px,calc(env(safe-area-inset-bottom)+80px))] z-40 mx-auto flex max-w-[520px] items-center gap-2 rounded-full border border-season-line bg-sheet p-1.5 ps-4 shadow-pop" data-rate-reminder>
        <button type="button" onClick={() => setOpen(true)} className="flex min-h-11 flex-1 items-center gap-2 text-start text-[14px] font-bold">
          <span className="text-[18px] text-[#f5b301]" aria-hidden>
            ★
          </span>
          {t("rateLast")}
        </button>
        <button type="button" onClick={dismiss} aria-label={t("close")} className="grid size-10 place-items-center rounded-full bg-control text-ink-3">
          ✕
        </button>
      </motion.div>
      <RateSheet open={open} code={last.code} initial={0} onClose={() => setOpen(false)} onDone={dismiss} />
    </>
  );
}

/** /r/<code>: rate an order from a link (a receipt, a message). */
export function RatePage({ code, rated, mayRate }: { code: string; rated: number | null; mayRate: boolean }) {
  const t = useT(menuDict);
  const [done, setDone] = useState<number | null>(rated);
  if (done) return <Thanks rating={done} />;
  if (!mayRate) return <p className="py-10 text-center text-[15px] text-ink-2">{t("rateNotYet")}</p>;
  return <RateForm code={code} initial={0} onDone={setDone} />;
}
