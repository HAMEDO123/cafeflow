"use client";

import { AnimatePresence, motion } from "motion/react";
import { Money } from "@/components/ui/money";
import { LocaleToggle } from "@/components/ui/locale-toggle";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { menuDict } from "@/i18n/dictionaries/menu";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { BellIcon, BillIcon, RippleButton } from "./call-button";
import { RateCard } from "./rate-order";
import type { TableOrder, TrackStep } from "./model";
import styles from "./menu.module.css";
import { StatusAnimation, type AnimationFiles, type AnimationKey } from "./status-animation";

const STEP_KEYS = ["received", "confirmed", "preparing", "ready"] as const;
const NAMED_TITLES = new Set(["title_received", "title_served", "title_addon", "driveTitle_received", "driveTitle_ready", "driveTitle_addon", "pickupTitle_received", "pickupTitle_ready", "pickupTitle_addon"]);

type Props = {
  order: TableOrder;
  tableLabel: string;
  /** Drive-thru: the number to say at the window (no table, no waiter). */
  drive?: { number: number; mayAdd: boolean } | null;
  /** Ordered ahead (with `drive` set): the counter instead of the window. */
  pickup?: boolean;
  branchName: string;
  step: TrackStep;
  openCalls: { kind: "waiter" | "bill" }[];
  animations: AnimationFiles;
  fallbackImage: string | null;
  live: boolean;
  onBack: () => void;
  onAddMore: () => void;
  onCall: (kind: "waiter" | "bill") => void;
  /** Paying from the phone is set up: show "Pay the bill". */
  onlinePay?: boolean;
  onPay?: () => void;
};

/** Playful live tracking: floating cup / character clip, 4-step progress, rounds and items. */
export function OrderTracking({ order, tableLabel, drive = null, pickup = false, branchName, step, openCalls, animations, fallbackImage, live, onBack, onAddMore, onCall, onlinePay = false, onPay }: Props) {
  const t = useT(menuDict);
  const { locale } = useLocale();
  /** The drive-thru wording, or the order-ahead one (same keys with "pickup"). */
  const dk = <K extends string>(key: K) => (pickup ? key.replace(/^drive/, "pickup") : key) as "driveInfo";
  const isAddon = step === 0 && order.rounds.length > 1 && order.rounds.some((r) => r.round > 1 && r.status === "pending");
  const waiterCalled = openCalls.some((c) => c.kind === "waiter");
  const billCalled = openCalls.some((c) => c.kind === "bill");
  const titleKey = drive ? dk(isAddon ? "driveTitle_addon" : `driveTitle_${STEP_KEYS[step]}`) as string : isAddon ? "title_addon" : order.status === "served" && step === 3 ? "title_served" : `title_${STEP_KEYS[step]}`;
  // The guest's name, once, in the title, and only at the start and the end ("Got your order, Sara" ... "Enjoy, Sara!").
  const title = order.guestName && NAMED_TITLES.has(titleKey) ? t(`${titleKey}_n` as "title_served_n", { name: order.guestName }) : t(titleKey as "title_served");
  const anim: AnimationKey = STEP_KEYS[step];
  const liveItems = order.items;
  const due = Math.max(0, order.total - (order.paidTotal - order.refundedTotal));
  // The bill can be paid from here once the waiter confirmed everything on it.
  const canPay = onlinePay && !drive && !!onPay && due > 0 && order.status !== "pending" && !order.rounds.some((r) => r.status === "pending");

  return (
    <div className="mx-auto flex min-h-dvh max-w-[560px] flex-col gap-5 px-5 pt-[max(18px,env(safe-area-inset-top))] pb-[max(24px,env(safe-area-inset-bottom))]">
      <div className="flex items-center justify-between">
        <button type="button" onClick={onBack} className="-ms-2 flex min-h-11 items-center gap-1.5 px-2 text-[14px] text-price">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" className="ltr:rotate-180" aria-hidden>
            <path d="m9 6 6 6-6 6" />
          </svg>
          {t("backToMenu")}
        </button>
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5 text-[12px] text-ink-3" role="status">
            <span className={cn("size-2 rounded-full", live ? cn("bg-[#3ddc84]", styles.live) : "bg-warning")} aria-hidden />
            {live ? t("live") : t("reconnecting")}
          </span>
          <LocaleToggle />
          <ThemeToggle />
        </div>
      </div>

      <div className="mt-1 text-center">
        <StatusAnimation step={anim} files={animations} fallbackImage={fallbackImage} size={176} />
        {drive ? (
          <>
            <motion.div
              key={step === 3 ? "ready" : "wait"}
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={spring.pop}
              data-drive-number={drive.number}
              className={cn("mx-auto mt-4 flex w-fit min-w-44 flex-col items-center rounded-[28px] px-8 pt-3 pb-4 transition-colors duration-700", step === 3 ? "bg-action text-white shadow-[0_16px_44px_rgba(14,122,67,.45)]" : "bg-info-soft text-info-ink")}
            >
              <span className="text-[14px] font-bold">{t(dk("driveYourNumber"))}</span>
              <span className="tabular text-[84px] leading-none font-black">{drive.number}</span>
            </motion.div>
            <p className="mt-4 text-[13px] text-ink-3">
              {t(dk("drive"))} · {t("atBranch", { branch: branchName })}
              {order.carInfo ? ` · ${order.carInfo}` : ""}
            </p>
          </>
        ) : (
          <p className="mt-4 text-[13px] text-ink-3">{t("orderNumberTable", { number: order.number, label: tableLabel })} · {t("atBranch", { branch: branchName })}</p>
        )}
        <AnimatePresence mode="wait" initial={false}>
          <motion.h1
            key={title}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={spring.press}
            className="mt-1 text-[24px] font-bold"
            aria-live="polite"
          >
            {title}
          </motion.h1>
        </AnimatePresence>
      </div>

      <Progress step={step} labels={STEP_KEYS.map((k) => t(drive ? dk(`driveStep_${k}`) : `step_${k}`))} />

      {waiterCalled && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-3 rounded-2xl border border-season-line bg-season-soft/60 p-2.5"
          role="status"
        >
          <StatusAnimation step="callWaiter" files={animations} size={52} className="mx-0 shrink-0" />
          <p className="text-[14px] font-semibold">{t("waiterOnWay")}</p>
        </motion.div>
      )}

      <p className="rounded-2xl border border-line bg-field px-4 py-3.5 text-[13px] leading-[1.7] text-price">{drive ? t(dk(step === 3 ? "driveInfoReady" : "driveInfo")) : t("trackInfo")}</p>

      {step === 3 && order.feedback && <RateCard code={order.feedback.code} rated={order.feedback.rated} />}

      <section className="flex flex-col gap-3" aria-label={t("yourOrder")}>
        {order.rounds.map((r) => {
          const items = liveItems.filter((i) => i.addedRound === r.round);
          return (
            <div key={r.round} className="rounded-2xl border border-line bg-surface">
              <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
                <span className="text-[13px] font-bold">{r.round === 1 ? t("roundFirst") : t("roundN", { n: r.round - 1 })}</span>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-bold",
                    r.status === "pending" && "bg-season-soft text-season-ink",
                    r.status === "accepted" && "bg-action-soft text-success-ink",
                    r.status === "rejected" && "bg-danger-soft text-danger-ink",
                  )}
                >
                  {t(drive && r.status === "pending" ? dk("driveRound_pending") : `round_${r.status}`)}
                </span>
              </div>
              <ul className="divide-y divide-line px-4">
                {items.map((i) => {
                  const opts = [i.size && (locale === "ar" ? i.size.nameAr : i.size.nameEn), ...i.options.map((o) => (locale === "ar" ? o.nameAr : o.nameEn))].filter(Boolean).join(" · ");
                  return (
                    <li key={i.id} className={cn("flex items-start gap-3 py-2.5", i.status === "void" && "opacity-45")}>
                      <span className="tabular mt-px min-w-6 text-[13px] font-bold text-ink-2">{i.qty}×</span>
                      <div className="min-w-0 flex-1">
                        <p className={cn("text-[14px] font-semibold", i.status === "void" && "line-through")}>{pick(i, "name", locale)}</p>
                        {opts && <p className="text-[12px] text-ink-3">{opts}</p>}
                        {i.note && <p className="text-[12px] text-ink-3">“{i.note}”</p>}
                      </div>
                      <Money fils={i.total} className="text-[13px] text-price-warm" />
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
        <div className="flex items-center justify-between px-1">
          <span className="text-[14px] text-ink-2">
            {t("total")}
            {order.paymentStatus === "paid" && <span className="ms-2 rounded-full bg-action-soft px-2 py-0.5 text-[11px] font-bold text-success-ink">{t("paid")}</span>}
            {drive && order.paymentStatus !== "paid" && <span className="ms-2 rounded-full bg-control px-2 py-0.5 text-[11px] font-bold text-ink-2">{t(dk("drivePayAtWindow"))}</span>}
          </span>
          <Money fils={order.total} className="text-[18px] font-bold" />
        </div>
      </section>

      <div className="mt-auto flex flex-col gap-2.5 pt-2">
        {(!drive || drive.mayAdd) && <motion.button
          type="button"
          onClick={onAddMore}
          whileTap={{ scale: 0.97 }}
          transition={spring.press}
          className="h-14 rounded-full bg-action text-[16px] font-bold text-white shadow-[0_10px_30px_rgba(14,122,67,.3)]"
        >
          {t("addMore")}
        </motion.button>}
        {canPay && (
          <motion.button
            type="button"
            onClick={onPay}
            whileTap={{ scale: 0.97 }}
            transition={spring.press}
            className="flex h-14 items-center justify-center gap-2 rounded-full bg-invert text-[16px] font-bold text-invert-ink"
            data-pay-bill
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <rect x="2" y="5" width="20" height="14" rx="2" />
              <path d="M2 10h20" />
            </svg>
            {t("payBill")} · <Money fils={due} />
          </motion.button>
        )}
        {!drive && <div className="grid grid-cols-2 gap-2.5">
          <RippleButton onClick={() => onCall("waiter")} active={waiterCalled} className="h-12 justify-center text-[14px]">
            <BellIcon />
            {t("callWaiter")}
          </RippleButton>
          <RippleButton onClick={() => onCall("bill")} active={billCalled} className="h-12 justify-center text-[14px]">
            <BillIcon />
            {t("requestBill")}
          </RippleButton>
        </div>}
      </div>
    </div>
  );
}

/** Orange bar + 4 dots; the bar animates with transform (scaleX), the current dot pulses. */
function Progress({ step, labels }: { step: TrackStep; labels: string[] }) {
  const { dir } = useLocale();
  return (
    <div className="px-1" role="progressbar" aria-valuemin={1} aria-valuemax={4} aria-valuenow={step + 1} aria-valuetext={labels[step]}>
      <div className="relative mx-[12.5%] h-1 rounded-full bg-line-2">
        <motion.div
          className="absolute inset-0 rounded-full bg-season"
          style={{ transformOrigin: dir === "rtl" ? "right" : "left" }}
          initial={false}
          animate={{ scaleX: step / 3 }}
          transition={{ duration: 0.8, ease: [0.4, 0, 0.2, 1] }}
        />
      </div>
      <div className="-mt-[13px] grid grid-cols-4">
        {labels.map((label, i) => {
          const done = i <= step;
          return (
            <div key={label} className="flex flex-col items-center gap-2">
              <span className="relative grid size-[22px] place-items-center">
                {i === step && <span className={cn("absolute inset-0 rounded-full bg-season", styles.pulseRing)} aria-hidden />}
                <motion.span
                  className={cn("relative size-[22px] rounded-full border-[3px] transition-colors duration-500", done ? "border-season bg-season" : "border-line-3 bg-bg")}
                  animate={{ scale: done ? 1.1 : 1 }}
                  transition={spring.pop}
                />
              </span>
              <span className={cn("text-center text-[11px]", done ? "text-ink" : "text-ink-4")}>{label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
