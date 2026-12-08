"use client";

import type { Role } from "@/lib/portals";
import { AnimatePresence, motion, useDragControls } from "motion/react";
import { useEffect, useState } from "react";
import { Money } from "@/components/ui/money";
import { api } from "@/lib/api";
import { waiterDict } from "@/i18n/dictionaries/waiter";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import type { OrderWithItems } from "@/server/orders";
import type { TableStatus } from "@/server/tables";
import { timeAgo } from "./waiter-model";

type Props = {
  table: TableStatus | null;
  order: OrderWithItems | null;
  role: Role;
  busy: string | null;
  now: number;
  onClose: () => void;
  onAccept: (round: number) => void;
  onReject: (round: number) => void;
  onStatus: (status: "ready" | "served") => void;
  onVoid: (itemId: number) => void;
  onDoneCall: (call: TableStatus["openCalls"][number]) => void;
  onClear: () => void;
};

/** Bottom drawer with the table's open order: rounds, items, accept/reject, ready/served, void. */
export function TableSheet({ table, order, role, busy, now, onClose, onAccept, onReject, onStatus, onVoid, onDoneCall, onClear }: Props) {
  const t = useT(waiterDict);
  const { locale } = useLocale();
  const [confirmVoid, setConfirmVoid] = useState<number | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  useEffect(() => setConfirmClear(false), [table?.id]);
  const drag = useDragControls();
  const open = !!table;
  // The bill's payments (method, time, amount): read when the sheet opens and whenever money moves on the order.
  const [payments, setPayments] = useState<{ id: number; method: "cash" | "card" | "cliq" | "online"; amount: number; tip?: number; createdAt: string }[]>([]);
  const orderId = order?.id ?? null;
  const moneyKey = order ? `${order.paidTotal}:${order.refundedTotal}` : "";
  useEffect(() => {
    setPayments([]);
    if (!orderId) return;
    let alive = true;
    api<{ payments: { id: number; method: "cash" | "card" | "cliq" | "online"; amount: number; tip?: number; createdAt: string }[] }>(`/api/orders/${orderId}`, { app: "waiter" })
      .then((d) => alive && setPayments(d.payments ?? []))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [orderId, moneyKey]);
  const clock = (iso: string) => new Date(iso).toLocaleTimeString(locale === "ar" ? "ar-JO-u-nu-latn" : "en-GB", { hour: "numeric", minute: "2-digit" });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.documentElement.style.overflow = prev;
    };
  }, [open, onClose]);

  const rounds = order ? [...new Set(order.items.map((i) => i.addedRound))].sort((a, b) => a - b) : [];
  const canVoidAccepted = role !== "waiter";
  // Clearing frees the QR for the next guests: offered whenever the table is held or has an order.
  const canClear = !!table && (table.occupied || !!order);
  // Only an open order can still owe money (a goodwill refund on a closed one must not lock the table).
  const unpaid = !!order && order.status !== "closed" && order.items.some((i) => i.status !== "void") && order.total - (order.paidTotal - order.refundedTotal) > 0;

  return (
    <AnimatePresence>
      {table && (
        <>
          <motion.div key="backdrop" className="fixed inset-0 z-40 bg-black/65" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} aria-hidden />
          <motion.div
            key="sheet"
            role="dialog"
            aria-modal="true"
            aria-label={t("tableN", { label: table.label })}
            className="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[88dvh] max-w-[640px] flex-col rounded-t-sheet border-t border-line bg-sheet shadow-pop"
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={spring.sheet}
            drag="y"
            dragListener={false}
            dragControls={drag}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={(_, info) => (info.offset.y > 120 || info.velocity.y > 600) && onClose()}
          >
            <div className="shrink-0 touch-none pt-2.5" onPointerDown={(e) => drag.start(e)}>
              <div className="mx-auto h-1.5 w-10 rounded-full bg-line-strong" aria-hidden />
            </div>
            <header className="flex touch-none items-center gap-3 border-b border-line px-4 pt-2 pb-3" onPointerDown={(e) => drag.start(e)}>
              <div className="min-w-0 flex-1">
                <h2 className="text-[22px] font-bold">
                  {t("tableN", { label: table.label })}
                  {order?.guestName && (
                    <span className="text-season-ink" data-sheet-guest>
                      {" · "}
                      <bdi>{order.guestName}</bdi>
                    </span>
                  )}
                </h2>
                {order && (
                  <p className="text-[13px] text-ink-3">
                    {t("orderN", { number: order.number })} · {order.status === "closed" && order.paymentStatus === "paid" ? t("paidClosed") : t(`status_${order.status}`)} · {timeAgo(t, order.createdAt, now)}
                  </p>
                )}
              </div>
              <button type="button" onClick={onClose} aria-label={t("close")} className="grid size-11 place-items-center rounded-full bg-control text-ink-2">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
              {table.openCalls.length > 0 && (
                <div className="mb-3 flex flex-col gap-2">
                  {table.openCalls.map((c) => (
                    <div key={c.id} className="flex items-center justify-between gap-3 rounded-[12px] border border-danger/50 bg-danger-surface px-3 py-2">
                      <span className="text-[14px] font-semibold text-danger-ink-2">
                        {c.kind === "bill" ? t("callBill") : t("callWaiter")} · {timeAgo(t, c.createdAt, now)}
                      </span>
                      <button type="button" onClick={() => onDoneCall(c)} disabled={busy === `c${c.id}`} className="h-11 rounded-full bg-invert px-4 text-[14px] font-bold text-invert-ink disabled:opacity-60">
                        {t("done")}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {!order ? (
                <p className="py-10 text-center text-ink-2">{table.occupied ? t("clearHint") : t("tableEmpty")}</p>
              ) : (
                <div className="flex flex-col gap-3">
                  {order.note && (
                    <p className="rounded-[12px] border border-warning/40 bg-warning-soft px-3 py-2 text-[13px] text-warning">
                      {t("orderNote")}: {order.note}
                    </p>
                  )}
                  {rounds.map((round) => {
                    const items = order.items.filter((i) => i.addedRound === round);
                    const pending = items.some((i) => i.status === "pending");
                    return (
                      <section key={round} className={cn("rounded-tile border bg-surface", pending ? "border-season-line" : "border-line")}>
                        <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-2">
                          <span className="text-[13px] font-bold">{t("roundN", { n: round })}</span>
                          {pending && <span className="rounded-full bg-season px-2 py-0.5 text-[11px] font-bold text-white">{t("newOrder")}</span>}
                        </div>
                        <ul className="divide-y divide-line px-3.5">
                          {items.map((i) => {
                            const opts = [i.size && pick(i.size, "name", locale), ...i.options.map((o) => pick(o, "name", locale))].filter(Boolean).join(" · ");
                            const voidable = i.status !== "void" && !i.paid && (i.status === "pending" || canVoidAccepted);
                            return (
                              <li key={i.id} className={cn("flex items-start gap-2.5 py-2.5", i.status === "void" && "opacity-45")}>
                                <span className="tabular min-w-6 pt-px text-[15px] font-bold text-season-ink">{i.qty}×</span>
                                <div className="min-w-0 flex-1">
                                  <p className={cn("text-[15px] font-semibold", i.status === "void" && "line-through")}>{pick(i, "name", locale)}</p>
                                  {opts && <p className="text-[12px] text-ink-3">{opts}</p>}
                                  {i.note && <p className="text-[12px] text-warning">“{i.note}”</p>}
                                  <p className="mt-0.5 text-[11px] text-ink-3">
                                    {t(`item_${i.status}`)} · <Money fils={i.total} />
                                  </p>
                                </div>
                                {voidable &&
                                  (confirmVoid === i.id ? (
                                    <div className="flex shrink-0 gap-1.5">
                                      <button type="button" onClick={() => setConfirmVoid(null)} className="h-11 rounded-full border border-line px-3 text-[13px]">
                                        {t("close")}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busy === `v${i.id}`}
                                        onClick={() => {
                                          onVoid(i.id);
                                          setConfirmVoid(null);
                                        }}
                                        className="h-11 rounded-full bg-danger px-3 text-[13px] font-bold text-white disabled:opacity-60"
                                      >
                                        {t("voidItem")}
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmVoid(i.id)}
                                      aria-label={t("voidConfirm", { name: pick(i, "name", locale) })}
                                      className="grid size-11 shrink-0 place-items-center rounded-full border border-line text-ink-3 hover:text-danger-ink"
                                    >
                                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                                        <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
                                      </svg>
                                    </button>
                                  ))}
                              </li>
                            );
                          })}
                        </ul>
                        {pending && (
                          <div className="grid grid-cols-[1fr_2fr] gap-2 p-3">
                            <button type="button" onClick={() => onReject(round)} disabled={!!busy} className="h-12 rounded-full border border-danger/60 text-[14px] font-semibold text-danger-ink disabled:opacity-60">
                              {t("reject")}
                            </button>
                            <button type="button" onClick={() => onAccept(round)} disabled={!!busy} className="h-12 rounded-full bg-action text-[15px] font-bold text-white disabled:opacity-60">
                              {t("accept")}
                            </button>
                          </div>
                        )}
                      </section>
                    );
                  })}
                  <section className="rounded-tile border border-line bg-surface px-3.5 py-3" data-sheet-bill>
                    <h3 className="mb-1.5 flex items-center justify-between text-[13px] font-bold">
                      {t("billTitle")}
                      <span className={cn("text-[12px] font-semibold", order.paymentStatus === "paid" ? "text-success-ink" : "text-ink-3")}>
                        {order.paymentStatus === "paid" ? t("paid") : order.paymentStatus === "partial" ? t("partial") : t("unpaid")}
                      </span>
                    </h3>
                    {order.discount > 0 && (
                      <>
                        <BillRow label={t("billSubtotal")} fils={order.subtotal} />
                        <BillRow label={t("billDiscount")} fils={-order.discount} />
                      </>
                    )}
                    <BillRow label={t("billTax")} fils={order.tax} small />
                    <div className="mt-1 flex items-center justify-between">
                      <span className="text-[15px] font-bold">{t("total")}</span>
                      <Money fils={order.total} className="text-[18px] font-bold" />
                    </div>
                    {payments.length > 0 && (
                      <ul className="mt-2 border-t border-line pt-2" data-sheet-payments>
                        {payments.map((p) => (
                          <li key={p.id}>
                            <BillRow label={`${t(`pay_${p.method}`)} · ${clock(p.createdAt)}`} fils={p.amount} />
                            {(p.tip ?? 0) > 0 && <BillRow label={t("billTip")} fils={p.tip ?? 0} small />}
                          </li>
                        ))}
                      </ul>
                    )}
                    {order.refundedTotal > 0 && <BillRow label={t("billRefunded")} fils={-order.refundedTotal} />}
                    {order.status !== "cancelled" && order.total - (order.paidTotal - order.refundedTotal) > 0 && (
                      <div className="mt-1 flex items-center justify-between text-[14px] font-bold text-danger-ink">
                        <span>{t("billDue")}</span>
                        <Money fils={order.total - (order.paidTotal - order.refundedTotal)} />
                      </div>
                    )}
                  </section>
                </div>
              )}
            </div>

            {order && (order.status === "accepted" || order.status === "ready") && (
              // A waiter serves what the barista marked ready; a manager can still do either.
              role === "waiter" ? (
                <footer className="border-t border-line px-4 pt-3 pb-[max(14px,env(safe-area-inset-bottom))]">
                  {order.status === "ready" ? (
                    <motion.button type="button" whileTap={{ scale: 0.96 }} disabled={!!busy} onClick={() => onStatus("served")} className="h-14 w-full rounded-full bg-action text-[16px] font-bold text-white disabled:opacity-60" data-action="served">
                      {t("markServed")}
                    </motion.button>
                  ) : (
                    <div className="flex h-14 w-full items-center justify-center gap-2.5 rounded-full border border-dashed border-line-strong text-[15px] font-semibold text-ink-2" data-waiting-barista>
                      <motion.span className="size-2.5 rounded-full bg-season" animate={{ opacity: [1, 0.3, 1] }} transition={{ duration: 1.4, repeat: Infinity }} aria-hidden />
                      {t("waitingBarista")}
                    </div>
                  )}
                </footer>
              ) : (
                <footer className="grid grid-cols-2 gap-2 border-t border-line px-4 pt-3 pb-[max(14px,env(safe-area-inset-bottom))]">
                  {order.status === "accepted" ? (
                    <motion.button type="button" whileTap={{ scale: 0.96 }} disabled={!!busy} onClick={() => onStatus("ready")} className="h-14 rounded-full border border-action text-[16px] font-bold text-success-ink disabled:opacity-60">
                      {t("markReady")}
                    </motion.button>
                  ) : (
                    <span />
                  )}
                  <motion.button type="button" whileTap={{ scale: 0.96 }} disabled={!!busy} onClick={() => onStatus("served")} className="h-14 rounded-full bg-action text-[16px] font-bold text-white disabled:opacity-60">
                    {t("markServed")}
                  </motion.button>
                </footer>
              )
            )}
            {canClear && !(order && (order.status === "accepted" || order.status === "ready")) && (
              <footer className="flex flex-col gap-2 border-t border-line px-4 pt-3 pb-[max(14px,env(safe-area-inset-bottom))]">
                {unpaid && <p className="text-center text-[13px] text-ink-3">{t("clearNeedsPay")}</p>}
                <motion.button
                  type="button"
                  whileTap={unpaid ? undefined : { scale: 0.96 }}
                  disabled={!!busy || unpaid}
                  onClick={() => (confirmClear ? onClear() : setConfirmClear(true))}
                  className={cn(
                    "h-14 rounded-full text-[16px] font-bold transition-colors disabled:opacity-50",
                    confirmClear ? "bg-danger text-white" : "border border-line-strong text-ink",
                  )}
                >
                  {confirmClear ? t("clearConfirm") : t("clearTable")}
                </motion.button>
              </footer>
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

function BillRow({ label, fils, small }: { label: string; fils: number; small?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between", small ? "text-[12px] text-ink-3" : "text-[13px] text-ink-2")}>
      <span>{label}</span>
      <Money fils={fils} />
    </div>
  );
}
