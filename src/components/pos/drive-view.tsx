"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { CarFront, Check, HandCoins, MonitorPlay, QrCode, ShoppingBasket, XCircle, UserRound } from "@/components/ui/icons";
import { useConfirm } from "./overlay";
import { useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useNow } from "./clock";
import { orderDue, pendingRounds } from "./incoming-drawer";
import { usePosText } from "./lib/i18n";
import type { WireOrder } from "./lib/types";

/** Minutes a car may wait before its card turns amber, then red. */
const SLOW = 5;
const LATE = 9;
const clock = (m: number) => `${Math.floor(m)}:${String(Math.floor((m % 1) * 60)).padStart(2, "0")}`;

export type DriveLane = "new" | "preparing" | "ready";
export const laneOf = (o: WireOrder): DriveLane => (o.status === "pending" || pendingRounds(o).length > 0 ? "new" : o.status === "accepted" ? "preparing" : "ready");
export const driveOrders = (orders: WireOrder[]) => orders.filter((o) => o.type === "drive_thru").sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));

/** The drive-thru lane: a card per car with its number; new, being made, at the window. */
export function DriveView({ orders, open, token, onOpenTicket, onPay, onChanged }: { orders: WireOrder[]; open: boolean; token: string | null; onOpenTicket: (id: string) => Promise<void>; onPay: (id: string) => Promise<void>; onChanged: () => Promise<unknown> }) {
  const { t, err } = usePosText();
  const toast = useToast();
  const confirmer = useConfirm();
  const now = useNow(1000);
  const [busy, setBusy] = useState<string | null>(null);

  const act = async (id: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(id);
    try {
      await fn();
      if (done) toast.success(done);
    } catch (e) {
      toast.error(err(e));
    } finally {
      await onChanged();
      setBusy(null);
    }
  };
  const status = (o: WireOrder, s: string, done?: string) => act(o.id, () => api(`/api/orders/${o.id}/status`, { body: { status: s }, app: "pos" }), done);
  const round = (o: WireOrder, verb: "accept" | "reject") => act(o.id, () => api(`/api/orders/${o.id}/rounds/${pendingRounds(o)[0]}/${verb}`, verb === "accept" ? { method: "POST", app: "pos" } : { body: { reason: null }, app: "pos" }));
  const toggle = async () => {
    if (open && !(await confirmer.ask({ title: t("driveCloseConfirm"), confirmLabel: t("driveClosed"), danger: true }))) return;
    await act("toggle", () => api("/api/drive/open", { body: { open: !open }, app: "pos" }), t(open ? "driveClosedToast" : "driveOpened"));
  };

  const lanes: { lane: DriveLane; title: string; empty: string; tone: string }[] = [
    { lane: "new", title: t("driveNew"), empty: t("driveEmptyNew"), tone: "text-season-ink" },
    { lane: "preparing", title: t("drivePreparing"), empty: t("driveEmptyPreparing"), tone: "text-info-ink" },
    { lane: "ready", title: t("driveReady"), empty: t("driveEmptyReady"), tone: "text-success-ink" },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-drive-view>
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-5 py-3">
        <CarFront className="size-6 text-info-ink" aria-hidden />
        <h1 className="text-lg font-bold">{t("drive")}</h1>
        <button
          type="button"
          role="switch"
          aria-checked={open}
          data-action="drive-toggle"
          disabled={busy === "toggle"}
          onClick={() => void toggle()}
          className={cn("flex min-h-11 items-center gap-2.5 rounded-full border px-4 text-sm font-bold disabled:opacity-50", open ? "border-action bg-action-soft text-success-ink" : "border-danger/60 bg-danger-soft text-danger-ink")}
        >
          <span className={cn("flex h-6 w-11 items-center rounded-full p-0.5 transition-colors", open ? "justify-end bg-action" : "justify-start bg-danger")}>
            <motion.span layout transition={{ type: "spring", stiffness: 600, damping: 34 }} className="size-5 rounded-full bg-white" />
          </span>
          {open ? t("driveOpen") : t("driveClosed")}
        </button>
        <div className="flex-1" />
        {token && (
          <a href={`/d/${token}/board`} target="_blank" rel="noreferrer" className="flex min-h-11 items-center gap-2 rounded-full border border-line-strong px-4 text-sm font-semibold hover:bg-control">
            <MonitorPlay className="size-4" aria-hidden />
            {t("driveBoard")}
          </a>
        )}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-3 gap-3 p-3">
        {lanes.map(({ lane, title, empty, tone }) => {
          const list = orders.filter((o) => laneOf(o) === lane);
          return (
            <section key={lane} data-lane={lane} className="flex min-h-0 flex-col rounded-tile border border-line bg-panel">
              <h2 className={cn("flex items-center justify-between px-4 pt-3 pb-2 text-[15px] font-bold", tone)}>
                {title}
                <span className="tabular grid h-7 min-w-7 place-items-center rounded-full bg-control px-2 text-sm text-ink">{list.length}</span>
              </h2>
              <div className="no-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-3">
                {list.length === 0 && <p className="m-auto px-4 text-center text-[13px] text-ink-4">{empty}</p>}
                <AnimatePresence mode="popLayout" initial={false}>
                  {list.map((o) => (
                    <DriveCard
                      key={o.id}
                      order={o}
                      lane={lane}
                      now={now}
                      busy={busy === o.id}
                      onAccept={() => void round(o, "accept")}
                      onReject={async () => (await confirmer.ask({ title: t("driveRejectConfirm", { n: o.driveNumber ?? o.number }), confirmLabel: t("driveReject"), danger: true })) && void round(o, "reject")}
                      onReady={() => void status(o, "ready")}
                      onHand={() => void status(o, "closed", t("driveHanded", { n: o.driveNumber ?? o.number }))}
                      onNoShow={async () => (await confirmer.ask({ title: t("driveNoShowConfirm", { n: o.driveNumber ?? o.number }), confirmLabel: t("driveNoShow"), danger: true })) && void status(o, "cancelled")}
                      onPay={() => void act(o.id, () => onPay(o.id))}
                      onOpen={() => void act(o.id, () => onOpenTicket(o.id))}
                    />
                  ))}
                </AnimatePresence>
              </div>
            </section>
          );
        })}
      </div>
      {confirmer.node}
    </div>
  );
}

function DriveCard({ order: o, lane, now, busy, onAccept, onReject, onReady, onHand, onNoShow, onPay, onOpen }: { order: WireOrder; lane: DriveLane; now: number; busy: boolean; onAccept: () => void; onReject: () => void; onReady: () => void; onHand: () => void; onNoShow: () => void; onPay: () => void; onOpen: () => void }) {
  const { t, name, money } = usePosText();
  const m = Math.max(0, (now - +new Date(o.createdAt)) / 60_000);
  const tone = m >= LATE ? "late" : m >= SLOW ? "slow" : "ok";
  const due = orderDue(o);
  const paid = due === 0 && o.paidTotal > 0;
  const pending = pendingRounds(o);
  const addition = lane === "new" && o.status !== "pending";
  // A new round shows only what was added.
  const items = o.items.filter((i) => i.status !== "void" && (!addition || i.addedRound === pending[0]));
  const main = "flex min-h-12 grow basis-full items-center justify-center gap-2 rounded-full px-3 text-sm font-bold text-white disabled:opacity-50";
  const side = "flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-full border border-line-strong px-2 text-[12px] whitespace-nowrap font-semibold text-ink hover:bg-control disabled:opacity-50";
  return (
    <motion.article
      layout
      data-drive={o.id}
      data-number={o.driveNumber ?? ""}
      initial={{ opacity: 0, y: -24, scale: 0.94 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.18 } }}
      transition={{ type: "spring", stiffness: 380, damping: 28 }}
      className={cn("shrink-0 overflow-hidden rounded-tile border-2 bg-surface", lane === "new" ? "border-season" : tone === "late" ? "border-danger" : tone === "slow" ? "border-warning" : "border-line")}
    >
      <header className="flex items-center gap-3 px-3.5 pt-3">
        <span className={cn("tabular grid h-16 min-w-16 place-items-center rounded-2xl px-2 text-[40px] leading-none font-black", lane === "ready" ? "bg-action text-white" : lane === "new" ? "bg-season text-white" : "bg-info-soft text-info-ink")}>{o.driveNumber ?? `#${o.number}`}</span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold text-ink-2">
            {o.source === "qr" ? <QrCode className="size-4" aria-hidden /> : <ShoppingBasket className="size-4" aria-hidden />}
            {addition && <span className="rounded-full bg-season-soft px-2 py-0.5 text-[11px] font-bold text-season-ink">{t("driveAddition")}</span>}
            {paid && <span className="rounded-full bg-action-soft px-2 py-0.5 text-[11px] font-bold text-success-ink">{t("paidChip")}</span>}
          </p>
          {o.guestName && (
            <p className="mt-0.5 flex items-center gap-1.5 truncate text-[14px] font-bold" data-guest={o.guestName}>
              <UserRound className="size-4 shrink-0 text-ink-3" aria-hidden />
              <span className="truncate">{o.guestName}</span>
            </p>
          )}
          {o.carInfo && (
            <p className="mt-0.5 flex items-center gap-1.5 truncate text-[14px] font-bold text-info-ink">
              <CarFront className="size-4 shrink-0" aria-hidden />
              <span className="truncate">{o.carInfo}</span>
            </p>
          )}
        </div>
        <div className="text-end">
          <p className={cn("tabular text-lg leading-tight font-black", tone === "late" ? "text-danger-ink" : tone === "slow" ? "text-warning" : "text-ink-2")} dir="ltr">
            {clock(m)}
          </p>
          <p className="tabular text-[14px] font-bold">{money(o.total)}</p>
        </div>
      </header>
      <ul className="px-3.5 py-2.5 text-[13px] leading-relaxed">
        {items.slice(0, 6).map((i) => (
          <li key={i.id} className="flex gap-1.5">
            <b className="tabular shrink-0">{i.qty}×</b>
            <span className="min-w-0">
              {name(i)}
              {(i.size || i.options.some((x) => x.price > 0) || i.note) && <span className="text-ink-3"> · {[i.size ? name(i.size) : "", ...i.options.filter((x) => x.price > 0).map((x) => name(x)), i.note ?? ""].filter(Boolean).join(" · ")}</span>}
            </span>
          </li>
        ))}
        {items.length > 6 && <li className="text-ink-3">+{items.length - 6}</li>}
      </ul>
      {o.note && <p className="mx-3.5 mb-2.5 rounded-control bg-season-soft px-3 py-1.5 text-[13px] font-bold text-season-ink">“{o.note}”</p>}
      <footer className="flex flex-wrap gap-2 px-3.5 pb-3.5">
        {lane === "new" ? (
          <>
            <motion.button type="button" whileTap={{ scale: 0.96 }} disabled={busy} data-action="accept" onClick={onAccept} className={cn(main, "basis-0 bg-action hover:brightness-110")}>
              <Check className="size-5" aria-hidden />
              {t("driveAccept")}
            </motion.button>
            <button type="button" disabled={busy} data-action="reject" onClick={onReject} className={cn(side, "min-h-12 max-w-28 border-danger/40 text-danger-ink hover:bg-danger-soft")}>
              <XCircle className="size-4" aria-hidden />
              {t("driveReject")}
            </button>
          </>
        ) : (
          <>
            {due > 0 ? (
              <motion.button type="button" whileTap={{ scale: 0.96 }} disabled={busy} data-action="pay" onClick={onPay} className={cn(main, "bg-season hover:brightness-110")}>
                <HandCoins className="size-5" aria-hidden />
                {t("drivePay", { amount: money(due) })}
              </motion.button>
            ) : (
              lane === "ready" && (
                <motion.button type="button" whileTap={{ scale: 0.96 }} disabled={busy} data-action="hand" onClick={onHand} className={cn(main, "bg-action hover:brightness-110")}>
                  <CarFront className="size-5" aria-hidden />
                  {t("driveHand")}
                </motion.button>
              )
            )}
            {lane === "preparing" && (
              <button type="button" disabled={busy} data-action="ready" onClick={onReady} className={side}>
                <Check className="size-4" aria-hidden />
                {t("driveMarkReady")}
              </button>
            )}
            <button type="button" disabled={busy} data-action="open" onClick={onOpen} className={side}>
              <ShoppingBasket className="size-4" aria-hidden />
              {t("driveOpenTicket")}
            </button>
            {o.paidTotal - o.refundedTotal <= 0 && (
              <button type="button" disabled={busy} data-action="no-show" onClick={onNoShow} className={cn(side, "border-danger/40 text-danger-ink hover:bg-danger-soft")}>
                <XCircle className="size-4" aria-hidden />
                {t("driveNoShow")}
              </button>
            )}
          </>
        )}
      </footer>
    </motion.article>
  );
}
