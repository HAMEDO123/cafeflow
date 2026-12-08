"use client";

import { BarChart3, CalendarClock, CarFront, Check, CloudOff, Languages, LockKeyhole, LogOut, MonitorPlay, MoreVertical, Printer, QrCode, ReceiptText, ShoppingCart } from "@/components/ui/icons";
import { openCustomerDisplay } from "./lib/customer-display";
import { AnimatePresence, motion } from "motion/react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { ThemeIcon } from "@/components/ui/theme-toggle";
import { commonDict } from "@/i18n/dictionaries/common";
import { hrDict } from "@/i18n/dictionaries/hr";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { useTheme } from "@/lib/use-theme";
import type { StreamStatus } from "@/lib/use-event-stream";
import { Clock } from "./clock";
import { timeText } from "./lib/format";
import { usePosText } from "./lib/i18n";
import type { PosBranch, PosSession, WireShift } from "./lib/types";

export type PosView = "sell" | "drive" | "orders" | "reports";

type Props = {
  session: PosSession;
  branch: PosBranch;
  shift: WireShift | null;
  view: PosView;
  onView: (v: PosView) => void;
  /** Table QR orders waiting; null at the drive-thru window (they don't take table orders). */
  incomingCount: number | null;
  /** This till is the drive-thru window. */
  atWindow: boolean;
  /** Drive-thru orders nobody accepted yet; null when the branch has no drive-thru. */
  driveCount: number | null;
  onOpenIncoming: () => void;
  stream: StreamStatus;
  /** Sales kept on this device: waiting to upload, and refused by the server. */
  offline: { waiting: number; failed: number };
  /** Tapped on the offline chip: try the waiting (and refused) sales again now. */
  onOffline: () => void;
  autoPrint: boolean;
  onToggleAutoPrint: () => void;
  onCloseShift: () => void;
  onRequests: () => void;
  /** Answers to their leave requests they haven't read. */
  unseenRequests: number;
  onLogout: () => void;
};

export function TopBar(p: Props) {
  const { t, name, locale } = usePosText();
  const sell = { v: "sell" as const, label: t("navSell"), icon: <ShoppingCart className="size-4" aria-hidden /> };
  const drive = p.driveCount !== null ? [{ v: "drive" as const, label: t("drive"), icon: <CarFront className="size-4" aria-hidden />, badge: p.driveCount }] : [];
  const nav: { v: PosView; label: string; icon: React.ReactNode; badge?: number }[] = [
    ...(p.atWindow ? [...drive, sell] : [sell, ...drive]),
    { v: "orders", label: t("navOrders"), icon: <ReceiptText className="size-4" aria-hidden /> },
    { v: "reports", label: t("navReports"), icon: <BarChart3 className="size-4" aria-hidden /> },
  ];
  return (
    <header className="flex h-16 shrink-0 items-center gap-4 border-b border-line px-5">
      <Image src="/cafeflow-icon-512.png" alt="CafeFlow" width={38} height={38} className="rounded-[9px]" priority />
      <div className="min-w-0">
        <div className="truncate text-[15px] font-bold">{t("brandBranch", { branch: name(p.branch) })}</div>
        <div className="truncate text-xs text-ink-4">
          {p.atWindow && (
            <span className="me-1 inline-flex items-center gap-1 rounded-full bg-info-soft px-1.5 py-px font-semibold text-info-ink" data-at-window>
              <CarFront className="size-3" aria-hidden />
              {t("driveTill")}
            </span>
          )}
          {p.session.name} · {p.shift ? t("shiftOpenSince", { time: timeText(p.shift.openedAt, locale) }) : t("noShift")}
        </div>
      </div>
      <div className="flex-1" />
      {p.shift && (
        <nav aria-label={t("title")} className="flex shrink-0 rounded-full border border-line-2 bg-sheet p-1">
          {nav.map((n) => {
            const on = n.v === p.view;
            return (
              <button
                key={n.v}
                type="button"
                aria-current={on ? "page" : undefined}
                onClick={() => p.onView(n.v)}
                className={cn("relative flex min-h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold whitespace-nowrap transition-colors", on ? "text-bg" : "text-ink-2 hover:text-ink")}
              >
                {on && <motion.span layoutId="pos-nav" className="absolute inset-0 rounded-full bg-ink" transition={{ type: "spring", stiffness: 500, damping: 38 }} aria-hidden />}
                <span className="relative flex items-center gap-1.5">
                  {n.icon}
                  {n.label}
                  {!!n.badge && (
                    <motion.span key={n.badge} initial={{ scale: 1.6 }} animate={{ scale: 1 }} data-drive-badge={n.badge} className="pos-badge tabular grid h-5 min-w-5 place-items-center rounded-full bg-season px-1 text-[12px] font-bold text-white">
                      {n.badge}
                    </motion.span>
                  )}
                </span>
              </button>
            );
          })}
        </nav>
      )}
      {p.shift && p.incomingCount !== null && (
        <motion.button
          type="button"
          whileTap={{ scale: 0.95 }}
          onClick={p.onOpenIncoming}
          className="relative flex min-h-11 items-center gap-2.5 rounded-full border border-line-strong bg-field-2 px-[18px] text-sm font-semibold whitespace-nowrap text-ink"
        >
          <QrCode className="size-[18px]" aria-hidden />
          {t("qrOrders")}
          <AnimatePresence>
            {!!p.incomingCount && (
              <motion.span
                key="badge"
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0 }}
                transition={{ type: "spring", stiffness: 500, damping: 20 }}
                className="pos-badge tabular grid h-6 min-w-6 place-items-center rounded-full bg-season px-1 text-[13px] font-bold text-white"
                aria-label={String(p.incomingCount)}
              >
                <motion.span key={p.incomingCount} initial={{ scale: 1.5 }} animate={{ scale: 1 }}>
                  {p.incomingCount}
                </motion.span>
              </motion.span>
            )}
          </AnimatePresence>
        </motion.button>
      )}
      {(p.offline.waiting > 0 || p.offline.failed > 0) && (
        <button
          type="button"
          onClick={p.onOffline}
          data-offline-chip
          title={t("offlineChipHint")}
          className={cn(
            "flex min-h-11 items-center gap-2 rounded-full border px-4 text-[13px] font-semibold whitespace-nowrap",
            p.offline.failed > 0 ? "border-danger-ink bg-danger-soft text-danger-ink" : "border-warning bg-warning-soft text-warning",
          )}
        >
          <CloudOff className="size-4" aria-hidden />
          {p.offline.waiting > 0 && <span className="tabular">{t("offlineWaiting", { n: p.offline.waiting })}</span>}
          {p.offline.failed > 0 && <span className="tabular">{t("offlineFailed", { n: p.offline.failed })}</span>}
        </button>
      )}
      <span className="flex items-center gap-2">
        {p.shift && <span
          className={cn("size-2 rounded-full", p.stream === "open" ? "bg-[#2fbf71]" : "bg-warning")}
          title={p.stream === "open" ? t("online") : t("reconnecting")}
          aria-label={p.stream === "open" ? t("online") : t("reconnecting")}
          role="img"
        />}
        <Clock />
      </span>
      <MoreMenu {...p} />
    </header>
  );
}

function MoreMenu({ shift, autoPrint, onToggleAutoPrint, onCloseShift, onRequests, unseenRequests, onLogout }: Props) {
  const th = useT(hrDict);
  const { t } = usePosText();
  const { toggleLocale } = useLocale();
  const { theme, toggleTheme } = useTheme();
  const tc = useT(commonDict);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const item = "flex min-h-12 w-full items-center gap-3 rounded-control px-3 text-start text-sm font-semibold hover:bg-control";
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={t("moreActions")}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((o) => !o)}
        className="relative grid size-11 place-items-center rounded-full border border-line-strong hover:bg-control"
      >
        <MoreVertical className="size-5" aria-hidden />
        {unseenRequests > 0 && <span className="absolute end-0 top-0 size-3 rounded-full border-2 border-bg bg-season" aria-hidden />}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            initial={{ opacity: 0, scale: 0.95, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -6 }}
            transition={{ type: "spring", stiffness: 500, damping: 34 }}
            className="absolute end-0 top-13 z-30 w-64 origin-top rounded-card border border-line-2 bg-sheet p-1.5 shadow-pop"
          >
            <button role="menuitem" type="button" className={item} onClick={() => (toggleLocale(), setOpen(false))}>
              <Languages className="size-4" aria-hidden />
              {t("language")}
            </button>
            <button role="menuitem" type="button" className={item} onClick={toggleTheme} aria-label={theme === "dark" ? tc("switchToLight") : tc("switchToDark")}>
              <ThemeIcon className="size-4" />
              {theme === "dark" ? tc("themeLight") : tc("themeDark")}
            </button>
            <button role="menuitemcheckbox" aria-checked={autoPrint} type="button" className={item} onClick={onToggleAutoPrint}>
              <Printer className="size-4" aria-hidden />
              <span className="flex-1">{t("autoPrint")}</span>
              {autoPrint && <Check className="size-4 text-success-ink" aria-hidden />}
            </button>
            <button role="menuitem" type="button" data-action="customer-display" className={item} onClick={() => (void openCustomerDisplay(), setOpen(false))}>
              <MonitorPlay className="size-4" aria-hidden />
              <span className="flex-1">{t("customerDisplay")}</span>
            </button>
            <button role="menuitem" type="button" data-action="my-requests" className={item} onClick={() => (onRequests(), setOpen(false))}>
              <CalendarClock className="size-4" aria-hidden />
              <span className="flex-1">{th("askLeave")}</span>
              {unseenRequests > 0 && <span className="size-2.5 rounded-full bg-season" aria-hidden />}
            </button>
            {shift && (
              <button role="menuitem" type="button" className={item} onClick={() => (onCloseShift(), setOpen(false))}>
                <LockKeyhole className="size-4" aria-hidden />
                {t("closeShift")}
              </button>
            )}
            <button role="menuitem" type="button" className={cn(item, "text-danger-ink")} onClick={() => (onLogout(), setOpen(false))}>
              <LogOut className="size-4" aria-hidden />
              {t("lock")}
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
