"use client";

import { QrCode, Check, Inbox, Send, X } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { DriverFields, driverBody, driverComplete, readDriver } from "./driver-fields";
import type { OrderWire } from "@/components/admin/bakery-order";
import { displayQty, unitKey } from "@/components/inventory/bakery-stock";
import { timeAgo } from "@/components/inventory/format";
import { usePortal } from "@/components/portal/portal-context";
import { useToast } from "@/components/ui";
import { errorMessage, errorsDict } from "@/i18n/dictionaries/errors";
import { invDict } from "@/i18n/dictionaries/inventory";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";

const toBase = (u: "g" | "ml" | "pcs", shown: number) => (u === "pcs" ? Math.round(shown) : Math.round(shown * 1000));

/**
 * The bakery's inbox: what each branch asked for, with what the bakery has of each item. Send it in
 * one tap (lower a quantity if there isn't enough), or say why it can't be sent.
 */
export function RequestsTab({ orders, onHand }: { orders: OrderWire[]; onHand: Record<number, number> }) {
  const t = useT(invDict);
  const open = orders.filter((o) => o.status === "open").sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
  const done = orders.filter((o) => o.status !== "open").slice(0, 10);
  return (
    <div className="mx-auto max-w-3xl px-4 pt-4 pb-6 md:px-8" data-requests>
      <h1 className="text-[22px] font-bold">{t("rqTitle")}</h1>
      <p className="mt-0.5 text-[13px] text-ink-3">{t("rqHint")}</p>
      {open.length > 0 && <DriverFields className="mt-4" />}
      {open.length === 0 ? (
        <div className="mt-8 flex flex-col items-center gap-2 py-10 text-center text-ink-3" data-requests-empty>
          <Inbox className="size-10" aria-hidden />
          <p className="text-[15px] font-semibold">{t("rqNone")}</p>
        </div>
      ) : (
        <div className="mt-4 flex flex-col gap-3">
          <AnimatePresence initial={false}>
            {open.map((o) => (
              <RequestCard key={o.id} order={o} onHand={onHand} />
            ))}
          </AnimatePresence>
        </div>
      )}
      {done.length > 0 && <Handled orders={done} />}
    </div>
  );
}

function RequestCard({ order, onHand }: { order: OrderWire; onHand: Record<number, number> }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { portal } = usePortal();
  const toast = useToast();
  const te = useT(errorsDict);
  // What to send, in shown units: what was asked, or what the bakery has if it's less.
  const [qty, setQty] = useState<Record<number, string>>(() => Object.fromEntries(order.lines.map((l) => [l.itemId, String(displayQty(l.baseUnit, Math.min(l.qty, Math.max(0, onHand[l.itemId] ?? 0))))])));
  const [declining, setDeclining] = useState(false);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const lines = order.lines.map((l) => ({ ...l, send: toBase(l.baseUnit, Number((qty[l.itemId] ?? "0").replace(",", ".")) || 0), have: Math.max(0, onHand[l.itemId] ?? 0) }));
  const sending = lines.filter((l) => l.send > 0);
  const branch = pick({ nameAr: order.branchAr, nameEn: order.branchEn }, "name", locale);

  const send = async () => {
    if (!sending.length) return toast.error(t("rqNothingToSend"));
    const driver = readDriver();
    if (!driverComplete(driver)) {
      document.querySelector("[data-driver-fields]")?.scrollIntoView({ block: "center", behavior: "smooth" });
      return toast.error(t("driverMissing"));
    }
    setBusy(true);
    try {
      await api("/api/inventory/transfers", { body: { toBranchId: order.branchId, note: t("rqTransferNote", { n: order.id }), driver: driverBody(driver), lines: sending.map((l) => ({ itemId: l.itemId, qty: l.send })), orderIds: [order.id] }, app: portal });
      toast.success(t("rqSent", { branch }));
    } catch (e) {
      toast.error(errorMessage(te, e));
    } finally {
      setBusy(false);
    }
  };
  const decline = async () => {
    if (!reply.trim()) return;
    setBusy(true);
    try {
      await api(`/api/stock-orders/${order.id}/decline`, { body: { reply: reply.trim() }, app: portal });
      toast.success(t("rqDeclined"));
    } catch (e) {
      toast.error(errorMessage(te, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.article layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 40 }} transition={spring.press} className="rounded-tile border border-season-line bg-surface p-3.5" data-request={order.id}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-[17px] font-bold">{branch}</span>
        <span className="rounded-full bg-season-soft px-2 py-0.5 text-[11.5px] font-bold text-season-ink">{t("rqNew")}</span>
        <span className="ms-auto text-[12px] text-ink-3">
          {order.requestedByName ?? "—"} · {timeAgo(order.createdAt, t, locale)}
        </span>
      </header>
      {order.note && <p className="mt-2 rounded-control bg-field px-3 py-1.5 text-[13.5px]">“{order.note}”</p>}
      <ul className="mt-3 divide-y divide-line">
        {lines.map((l) => {
          const short = l.have < l.qty;
          return (
            <li key={l.itemId} className="flex items-center gap-3 py-2" data-line={l.itemId}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-semibold">{pick(l, "name", locale)}</p>
                <p className={cn("text-[12px]", short ? "font-semibold text-danger-ink" : "text-ink-3")}>
                  {t("rqAsked", { qty: displayQty(l.baseUnit, l.qty), unit: t(unitKey(l.baseUnit)) })} · {t("rqHave", { qty: displayQty(l.baseUnit, l.have) })}
                  {l.send > 0 && l.send >= l.have && l.have < l.qty && <span data-all-you-have> · {t("rqAllYouHave")}</span>}
                </p>
              </div>
              <label className="flex shrink-0 items-center gap-1.5">
                <span className="text-[12px] text-ink-3">{t("rqSend")}</span>
                <input
                  inputMode="decimal"
                  value={qty[l.itemId] ?? ""}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const n = Number(raw.replace(",", "."));
                    const most = displayQty(l.baseUnit, l.have);
                    setQty((q) => ({ ...q, [l.itemId]: Number.isFinite(n) && n > most ? String(most) : raw }));
                  }}
                  className="tabular h-10 w-[72px] rounded-control border border-line-strong bg-input text-center text-[16px] font-bold focus:border-season focus:outline-none"
                  aria-label={`${t("rqSend")} ${pick(l, "name", locale)}`}
                  data-send-qty={l.itemId}
                />
              </label>
            </li>
          );
        })}
      </ul>
      {declining ? (
        <div className="mt-3 flex flex-col gap-2">
          <textarea rows={2} maxLength={300} value={reply} onChange={(e) => setReply(e.target.value)} placeholder={t("rqWhy")} autoFocus className="w-full resize-none rounded-control border border-line-strong bg-input px-3 py-2 text-[14px] focus:outline-none" data-reply />
          <div className="flex gap-2">
            <button type="button" disabled={busy || !reply.trim()} onClick={decline} className="min-h-11 flex-1 rounded-full bg-danger px-4 text-[14px] font-bold text-white disabled:opacity-50" data-action="confirm-decline">
              {t("rqDecline")}
            </button>
            <button type="button" onClick={() => setDeclining(false)} className="min-h-11 rounded-full border border-line-strong px-4 text-[14px] font-semibold">
              {t("rqBack")}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex gap-2">
          <motion.button type="button" whileTap={{ scale: 0.97 }} disabled={busy} onClick={send} className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full bg-action px-4 text-[15px] font-bold text-white disabled:opacity-60" data-action="send-request">
            <Send className="size-4 rtl:-scale-x-100" aria-hidden />
            {t("rqSendTo", { branch })}
          </motion.button>
          <button type="button" onClick={() => setDeclining(true)} className="flex min-h-12 items-center gap-1.5 rounded-full border border-line-strong px-4 text-[14px] font-semibold text-danger-ink" data-action="decline">
            <X className="size-4" aria-hidden />
            {t("rqCant")}
          </button>
        </div>
      )}
    </motion.article>
  );
}

function Handled({ orders }: { orders: OrderWire[] }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  return (
    <section className="mt-6">
      <h2 className="mb-1.5 text-[13px] font-bold text-ink-3">{t("rqHandled")}</h2>
      <ul className="divide-y divide-line rounded-tile border border-line bg-surface">
        {orders.map((o) => (
          <li key={o.id} className="flex items-start gap-3 px-3.5 py-2.5 text-[13px]" data-order={o.id} data-status={o.status}>
            <span className={cn("mt-0.5 grid size-6 shrink-0 place-items-center rounded-full", o.status === "sent" ? "bg-action-soft text-success-ink" : "bg-danger-soft text-danger-ink")}>{o.status === "sent" ? <Check className="size-3.5" aria-hidden /> : <X className="size-3.5" aria-hidden />}</span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                {pick({ nameAr: o.branchAr, nameEn: o.branchEn }, "name", locale)} · <span className="font-normal text-ink-3">{t(o.status === "sent" ? "rqSentLabel" : o.reply ? "rqDeclinedLabel" : "rqCancelledByBranch")}</span>
              </p>
              <p className="truncate text-ink-3">{o.lines.map((l) => `${displayQty(l.baseUnit, l.qty)} ${pick(l, "name", locale)}`).join("، ")}</p>
              {o.reply && <p className="text-danger-ink">“{o.reply}”</p>}
            </div>
            <span className="flex shrink-0 flex-col items-end gap-1">
              <span className="text-[11.5px] text-ink-3">{timeAgo(o.sentAt ?? o.createdAt, t, locale)}</span>
              {o.status === "sent" && o.transferId && (
                <a href={`/slip/${o.transferId}?print=1`} target="_blank" rel="noopener" className="flex h-8 items-center gap-1 rounded-full border border-line-strong px-2.5 text-[12px] font-semibold" data-action="print-slip">
                  <QrCode className="size-3.5" aria-hidden />
                  {t("slipShort")}
                </a>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
