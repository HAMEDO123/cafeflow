"use client";

import { Archive, ChevronDown, Pencil, Percent, Send, Trash2, Utensils } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { cn } from "@/lib/cn";
import { usePosText } from "./lib/i18n";
import { lineTotal, type Ticket, type TicketAction, type TicketLine, type TicketTotals } from "./lib/ticket";
import type { DeliveryApp } from "./lib/types";
import { Segmented } from "./segmented";
import { invDict } from "@/i18n/dictionaries/inventory";
import { useT } from "@/i18n/client";

type Props = {
  ticket: Ticket;
  totals: TicketTotals;
  taxRate: number;
  /** This till is the drive-thru window: it rings up drive-thru orders only. */
  drive: boolean;
  dispatch: (a: TicketAction) => void;
  heldCount: number;
  busy: boolean;
  onPay: () => void;
  onSend: () => void;
  onHold: () => void;
  onShowHeld: () => void;
  onPickTable: () => void;
  onClear: () => void;
  onEditLine: (line: TicketLine) => void;
  onVoidLine: (line: TicketLine) => void;
  onDiscountLine: (line: TicketLine) => void;
  onDiscountOrder: () => void;
  /** The order has items but nothing to collect. */
  onFinishFree: () => void;
  /** Inventory (managers only): products whose ingredients are below zero at this branch. */
  shortProductIds?: number[];
  /** The branch has tables, so a dine-in order must pick one. */
  hasTables?: boolean;
  /** Delivery apps switched on in Settings: offered beside takeaway / dine-in. */
  deliveryApps?: DeliveryApp[];
};

export function TicketPanel(p: Props) {
  const { t, money, neg, dir } = usePosText();
  const { ticket, totals } = p;
  const [openKey, setOpenKey] = useState<string | null>(null);
  const locked = !!ticket.orderId;
  const hasNew = ticket.lines.some((l) => !l.itemId);
  const baseTitle = ticket.orderId
    ? ticket.tableLabel
      ? t("tableN", { label: ticket.tableLabel })
      : ticket.driveNumber !== null
        ? t("driveN", { n: ticket.driveNumber })
      : ticket.deliveryApp
        ? `${t(ticket.deliveryApp)} #${ticket.externalRef ?? ""}`
      : t("orderN", { number: ticket.orderNumber ?? "" })
    : ticket.label || t("newOrder");
  const title = ticket.orderId && ticket.guestName ? `${baseTitle} · ${ticket.guestName}` : baseTitle;
  const sub = ticket.orderId
    ? [t("orderN", { number: ticket.orderNumber ?? "" }), ticket.type === "drive_thru" ? t("drive") : ticket.deliveryApp ? t(ticket.deliveryApp) : ticket.type === "pickup" ? t("pickup") : ticket.source === "qr" ? t("qrConfirmed") : ticket.type === "dine_in" ? t("dineIn") : t("takeaway")].join(" · ")
    : ticket.type === "dine_in"
      ? ticket.tableLabel
        ? `${t("dineIn")} · ${t("tableN", { label: ticket.tableLabel })}`
        : t("dineIn")
      : ticket.type === "delivery" && ticket.deliveryApp
        ? t(ticket.deliveryApp)
        : t(ticket.type === "drive_thru" ? "drive" : "takeaway");
  const free = totals.amountDue === 0 && ticket.lines.length > 0;
  // Dine-in at a branch with tables: the order has to sit at one before it is sent or paid.
  const needsTable = ticket.type === "dine_in" && !ticket.tableId && !ticket.orderId && !!p.hasTables;
  // A delivery-app order needs the app's order number (the courier asks for it).
  const needsRef = ticket.type === "delivery" && !ticket.orderId && !ticket.externalRef?.trim();
  const canPay = (totals.amountDue > 0 || free) && !p.busy && !needsTable && !needsRef;
  const apps = p.deliveryApps ?? [];
  const kind: "takeaway" | "dine_in" | "drive_thru" | "pickup" | DeliveryApp = ticket.type === "delivery" ? (ticket.deliveryApp ?? "talabat") : ticket.type;
  const discountTotal = totals.total;

  return (
    <aside className="flex w-[360px] shrink-0 flex-col border-s border-line bg-panel" aria-label={title}>
      <div className="flex items-start justify-between gap-2 px-[18px] pt-4 pb-2.5">
        <div className="min-w-0">
          <h2 className="truncate text-[17px] font-bold">{title}</h2>
          <p className="truncate text-xs text-ink-4">{sub}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={p.onShowHeld}
            className="relative flex min-h-9 items-center gap-1.5 rounded-full border border-line-strong px-3 text-xs text-ink-2 hover:text-ink"
          >
            <Archive className="size-3.5" aria-hidden />
            {t("held")}
            {p.heldCount > 0 && (
              <span className="tabular grid min-w-5 place-items-center rounded-full bg-season px-1 text-[11px] font-bold text-white">{p.heldCount}</span>
            )}
          </button>
          <button
            type="button"
            onClick={p.onClear}
            disabled={ticket.lines.length === 0 && !ticket.orderId}
            className="min-h-9 rounded-full border border-line-strong px-3 text-xs text-ink-2 hover:text-ink disabled:opacity-40"
          >
            {t("clear")}
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2 px-3 pb-2.5">
        <Segmented
          label={t("orderType")}
          size="sm"
          className="flex-1"
          value={kind}
          onChange={(v) => {
            if (v === "talabat" || v === "careem") return p.dispatch({ type: "setApp", app: v });
            p.dispatch({ type: "setType", orderType: v });
            if (v === "dine_in" && !ticket.tableId && p.hasTables) p.onPickTable();
          }}
          options={
            p.drive
              ? [{ value: "drive_thru" as const, label: t("driveShort") }]
              : [
                  { value: "takeaway", label: t("takeaway"), disabled: locked && ticket.type !== "takeaway" },
                  { value: "dine_in", label: t("dineIn"), disabled: locked && ticket.type !== "dine_in" },
                  ...apps.map((a) => ({ value: a, label: t(a), disabled: locked && ticket.deliveryApp !== a })),
                ]
          }
        />
        <AnimatePresence initial={false}>
          {ticket.type === "dine_in" && !locked && (
            <motion.button
              type="button"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              onClick={p.onPickTable}
              className={cn(
                "flex min-h-11 items-center gap-1.5 rounded-control border px-3 text-sm font-semibold",
                ticket.tableId ? "border-season bg-season-soft text-season-ink" : needsTable ? "border-2 border-season text-season-ink hover:bg-season-soft" : "border-line-strong text-ink hover:bg-control",
              )}
            >
              <Utensils className="size-4" aria-hidden />
              {ticket.tableLabel ? t("tableN", { label: ticket.tableLabel }) : t("chooseTable")}
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      {ticket.type === "delivery" && ticket.deliveryApp && !locked && (
        <label className="mx-3 mb-2 flex flex-col gap-1" data-app-ref>
          <span className="text-xs font-semibold text-ink-3">{t("appRef", { app: t(ticket.deliveryApp) })}</span>
          <input
            value={ticket.externalRef ?? ""}
            onChange={(e) => p.dispatch({ type: "setRef", ref: e.target.value.slice(0, 30) })}
            inputMode="numeric"
            dir="ltr"
            placeholder="#"
            aria-invalid={needsRef || undefined}
            className={cn("h-11 rounded-control border bg-field px-3 text-[16px] font-bold tabular", needsRef ? "border-2 border-season" : "border-line-strong")}
          />
        </label>
      )}
      {ticket.orderId && ticket.note && (
        <p data-ticket-note className="mx-3 mb-2 rounded-control border border-season-line bg-season-soft px-3 py-2 text-sm font-bold text-season-ink">
          <span className="me-1.5 text-xs font-semibold opacity-80">{t("guestNote")}:</span>
          <bdi>{ticket.note}</bdi>
        </p>
      )}
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pb-2">
        {ticket.lines.length === 0 && <p className="m-auto text-center text-[13px] text-ink-5">{t("emptyTicket")}</p>}
        <AnimatePresence initial={false}>
          {ticket.lines.map((line) => (
            <LineCard
              key={line.key}
              line={line}
              discount={totals.lines.find((l) => l.key === line.key)?.amount ?? 0}
              open={openKey === line.key}
              onToggle={() => setOpenKey((k) => (k === line.key ? null : line.key))}
              slideFrom={dir === "rtl" ? 30 : -30}
              {...p}
            />
          ))}
        </AnimatePresence>
      </div>

      <div className="flex flex-col gap-1.5 border-t border-line px-[18px] pt-3.5 pb-[18px]">
        {discountTotal > 0 && (
          <>
            <Row label={t("subtotal")} value={money(totals.subtotal)} />
            <Row label={t("discount")} value={neg(discountTotal)} className="text-season-ink" />
          </>
        )}
        <Row label={t("taxIncluded", { rate: p.taxRate })} value={money(totals.tax)} />
        <div className="flex items-center justify-between text-[22px] font-bold">
          <span>{t("total")}</span>
          <motion.span key={totals.grand} initial={{ scale: 1.08 }} animate={{ scale: 1 }} className="tabular">
            {money(totals.grand)}
          </motion.span>
        </div>
        {totals.netPaid > 0 && (
          <>
            <Row label={t("paid")} value={money(totals.netPaid)} />
            <Row label={t("remaining")} value={money(totals.amountDue)} className="font-bold text-ink" />
          </>
        )}
        <div className="mt-1.5 flex gap-2">
          <SmallAction icon={<Percent className="size-4" aria-hidden />} label={t("discount")} onClick={p.onDiscountOrder} disabled={ticket.lines.length === 0 || p.busy} />
          <SmallAction icon={<Archive className="size-4" aria-hidden />} label={t("hold")} onClick={p.onHold} disabled={!hasNew || p.busy} />
          {ticket.type !== "takeaway" && ticket.type !== "delivery" && (
            <SmallAction icon={<Send className="size-4" aria-hidden />} label={t(ticket.type === "drive_thru" ? "driveSend" : "send")} onClick={p.onSend} disabled={(!hasNew && !ticket.discountsDirty) || p.busy || needsTable} grow />
          )}
        </div>
        <motion.button
          type="button"
          whileTap={canPay ? { scale: 0.97 } : undefined}
          onClick={needsTable ? p.onPickTable : free ? p.onFinishFree : p.onPay}
          disabled={!canPay && !(needsTable && ticket.lines.length > 0 && !p.busy)}
          data-needs-table={needsTable || undefined}
          className={cn(
            "tabular mt-2 h-14 w-full rounded-full text-base font-bold text-ink transition-[filter,background-color]",
            canPay ? "bg-action text-white hover:brightness-110" : needsTable && ticket.lines.length > 0 ? "border-2 border-season bg-season-soft text-season-ink" : "bg-chip text-ink-2",
          )}
        >
          {needsTable ? t("pickTableFirst") : needsRef && ticket.lines.length > 0 ? t("appRefFirst") : free ? t("finishOrder") : t("pay", { amount: money(totals.amountDue) })}
        </motion.button>
      </div>
    </aside>
  );
}

function Row({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className={cn("flex justify-between text-[13px] text-ink-3", className)}>
      <span>{label}</span>
      <span className="tabular">{value}</span>
    </div>
  );
}

function SmallAction({ icon, label, onClick, disabled, grow }: { icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean; grow?: boolean }) {
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.95 }}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex min-h-11 items-center justify-center gap-1.5 rounded-control border border-line-strong px-3 text-[13px] font-semibold text-ink hover:bg-control disabled:opacity-40",
        grow ? "flex-[1.4]" : "flex-1",
      )}
    >
      {icon}
      {label}
    </motion.button>
  );
}

function LineCard({
  line,
  discount,
  open,
  onToggle,
  slideFrom,
  dispatch,
  onEditLine,
  onVoidLine,
  onDiscountLine,
  shortProductIds,
}: Props & { line: TicketLine; discount: number; open: boolean; onToggle: () => void; slideFrom: number }) {
  const { t, name, money, locale } = usePosText();
  const committed = !!line.itemId;
  const meta = [...(locale === "ar" ? line.metaAr : line.metaEn), line.note].filter(Boolean).join(" · ");
  return (
    <motion.div
      layout
      initial={{ opacity: 0, x: slideFrom }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: slideFrom, transition: { duration: 0.18 } }}
      transition={{ type: "spring", stiffness: 380, damping: 32 }}
      className={cn("shrink-0 overflow-hidden rounded-control border bg-surface", open ? "border-line-strong" : "border-line")}
    >
      <button type="button" onClick={onToggle} aria-expanded={open} aria-label={`${name(line)} · ${t("lineMenu")}`} className="flex w-full items-center gap-2.5 px-3 py-2.5 text-start">
        <motion.span key={line.qty} initial={{ scale: 1.25 }} animate={{ scale: 1 }} className="tabular grid h-7 min-w-7 place-items-center rounded-lg bg-chip px-1 text-[13px] font-bold">
          {line.qty}×
        </motion.span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold">{name(line)}</span>
          {(meta || committed) && (
            <span className="block truncate text-[11px] text-ink-4">
              {committed && <span className={cn("me-1", line.paid ? "text-success-ink" : "text-season-ink")}>{line.paid ? t("paidChip") : t("committed")}</span>}
              {committed && line.productId && shortProductIds?.includes(line.productId) && <ShortBadge />}
              {meta}
            </span>
          )}
        </span>
        <span className="flex flex-col items-end">
          <span className={cn("tabular text-[13px] font-semibold", discount > 0 && "text-ink-3 line-through")}>{money(lineTotal(line))}</span>
          {discount > 0 && <span className="tabular text-[13px] font-semibold text-season-ink">{money(lineTotal(line) - discount)}</span>}
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-ink-3 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-col gap-2 border-t border-line px-3 py-2.5">
            {!committed && (
              <div className="flex items-center gap-2">
                <QuantityStepper value={line.qty} onChange={(qty) => dispatch({ type: "qty", key: line.key, qty })} size="sm" />
                <label className="sr-only" htmlFor={`note-${line.key}`}>
                  {t("lineNote")}
                </label>
                <input
                  id={`note-${line.key}`}
                  value={line.note}
                  maxLength={200}
                  onChange={(e) => dispatch({ type: "note", key: line.key, note: e.target.value })}
                  placeholder={t("lineNotePlaceholder")}
                  className="h-11 min-w-0 flex-1 rounded-control border border-line bg-field-2 px-3 text-sm text-ink outline-none placeholder:text-ink-3 focus:border-line-strong"
                />
              </div>
            )}
            <div className="flex gap-2">
              {!committed && line.productId && (
                <LineBtn onClick={() => onEditLine(line)} icon={<Pencil className="size-3.5" aria-hidden />} label={t("lineEditShort")} />
              )}
              <LineBtn onClick={() => onDiscountLine(line)} icon={<Percent className="size-3.5" aria-hidden />} label={t("discount")} active={!!line.discount} />
              {!line.paid && (
                <LineBtn
                  onClick={() => (committed ? onVoidLine(line) : dispatch({ type: "remove", key: line.key }))}
                  icon={<Trash2 className="size-3.5" aria-hidden />}
                  label={committed ? t("voidShort") : t("remove")}
                  danger
                />
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function LineBtn({ onClick, icon, label, danger, active }: { onClick: () => void; icon: React.ReactNode; label: string; danger?: boolean; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-control border px-2 text-xs font-semibold transition-colors",
        danger ? "border-danger/40 text-danger-ink hover:bg-danger-soft" : active ? "border-season bg-season-soft text-season-ink" : "border-line-strong text-ink hover:bg-control",
      )}
    >
      {icon}
      {label}
    </button>
  );
}

/** Small "negative stock" badge on a sold line (managers only; see /api/inventory/short). */
function ShortBadge() {
  const t = useT(invDict);
  return <span className="me-1 rounded-full bg-danger-soft px-1.5 py-px text-[10px] font-semibold text-danger-ink">{t("shortBadge")}</span>;
}
