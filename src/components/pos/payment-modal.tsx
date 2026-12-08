"use client";

import { Check, CloudOff, Printer } from "@/components/ui/icons";
import { motion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { newRequestId } from "@/lib/request-id";
import { quickCashAmounts, splitEven } from "@/server/pos-math";
import { AmountPad, cleanAmountText, filsToText, toFils } from "./amount-pad";
import { orderDue } from "./incoming-drawer";
import { usePosText } from "./lib/i18n";
import { isConnectionError, timeoutSignal, type OfflineSell, type OfflineWhy } from "./lib/offline";
import type { PosKey } from "@/i18n/dictionaries/pos";
import type { DeliveryApp, PaymentMethod, PosOrderDetail, WirePayment } from "./lib/types";
import { PosModal } from "./overlay";
import { PaidSlip } from "./paid-slip";
import { Segmented } from "./segmented";

type Mode = "full" | "amount" | "items";
const METHODS: PaymentMethod[] = ["cash", "card", "cliq"];

export type PaymentModalProps = {
  open: boolean;
  onClose: () => void;
  /** A delivery-app order: the only way to pay is "through the app", in full. */
  deliveryApp?: DeliveryApp | null;
  /** Local preview of what's due before the order exists on the server. */
  previewDue: number;
  /** Creates/updates the server order from the ticket; returns the fresh order. */
  ensureCommitted: () => Promise<PosOrderDetail>;
  /** After every payment (partial or final). */
  onPaid: (detail: PosOrderDetail) => void;
  /** Fully paid and the success animation finished (or "new sale" tapped). */
  onDone: (detail: PosOrderDetail) => void;
  onPrint: (detail: PosOrderDetail) => void;
  /**
   * Selling with no connection: `likely` = the connection is most likely down right now (don't wait
   * for the server), `why` = why this ticket can't be kept on the device, `sell` keeps it there.
   */
  offline?: { likely: boolean; why: OfflineWhy | string | null; sell: OfflineSell };
};

export function PaymentModal(props: PaymentModalProps) {
  const { t } = usePosText();
  /** True while a payment is being sent: the window can't be closed under it. */
  const locked = useRef(false);
  return (
    <PosModal open={props.open} onClose={() => locked.current || props.onClose()} title={t("payTitle")} hideTitle width={880} className="h-[min(660px,calc(100dvh-32px))]">
      {props.open && <PaymentBody {...props} locked={locked} />}
    </PosModal>
  );
}

function PaymentBody({ previewDue, ensureCommitted, onPaid, onDone, onPrint, onClose, locked, offline, deliveryApp }: PaymentModalProps & { locked: RefObject<boolean> }) {
  const { t, money, name, err } = usePosText();
  const toast = useToast();
  const [mode, setMode] = useState<Mode>("full");
  const [method, setMethod] = useState<PaymentMethod>(deliveryApp ? "app" : "cash");
  const methods: PaymentMethod[] = deliveryApp ? ["app"] : METHODS;
  /** Cash the guest handed over, as typed; empty means the exact amount. */
  const [cashText, setCashText] = useState("");
  /** Which field the on-screen keypad types into when both are on screen (split by amount + cash). */
  const [focus, setFocus] = useState<"part" | "cash">("cash");
  const [part, setPart] = useState("");
  const [selected, setSelected] = useState<number[]>([]);
  const [detail, setDetail] = useState<PosOrderDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const payId = useRef<{ body: string; id: string } | null>(null);
  useEffect(() => {
    locked.current = busy;
    return () => {
      locked.current = false;
    };
  }, [busy, locked]);
  const [done, setDone] = useState<{ detail: PosOrderDetail; change: number } | null>(null);

  const due = detail ? orderDue(detail) : previewDue;
  const unpaidItems = useMemo(() => (detail?.items ?? []).filter((i) => i.status !== "void" && !i.paid), [detail]);
  const itemsSum = unpaidItems.filter((i) => selected.includes(i.id)).reduce((s, i) => s + i.total, 0);
  const amount = mode === "full" ? due : mode === "amount" ? Math.min(toFils(part), due) : Math.min(itemsSum, due);
  const cashGiven = cashText ? toFils(cashText) : amount;
  const change = method === "cash" ? Math.max(0, cashGiven - amount) : 0;
  const cashShort = method === "cash" && cashGiven < amount;
  const canConfirm = amount > 0 && !busy && !cashShort;
  const target: "part" | "cash" | null =
    mode === "amount" && (focus === "part" || method !== "cash") ? "part" : method === "cash" ? "cash" : null;

  // Splitting by item needs the server's item ids, so commit as soon as that mode is chosen.
  useEffect(() => {
    if (mode !== "items" || detail) return;
    let cancelled = false;
    setBusy(true);
    ensureCommitted()
      .then((d) => !cancelled && setDetail(d))
      .catch((e) => {
        if (cancelled) return;
        toast.error(err(e));
        setMode("full");
      })
      .finally(() => setBusy(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // Auto-finish after the check animation (longer when there is change to hand back).
  useEffect(() => {
    if (!done) return;
    const id = setTimeout(() => onDone(done.detail), done.change > 0 ? 3600 : 2300);
    return () => clearTimeout(id);
  }, [done, onDone]);

  const resetStep = () => {
    setCashText("");
    setPart("");
    setSelected([]);
  };

  /** No connection: keep the sale on this till. `committed` = the order this payment had just made on the server. */
  const keepOffline = (committed?: PosOrderDetail) => {
    if (!offline) return;
    if (mode !== "full" || (method !== "cash" && method !== "card")) return void toast.error(t("offlineFullOnly"));
    const res = offline.sell({ method, ...(method === "cash" && cashGiven > amount ? { tendered: cashGiven } : {}) }, committed);
    if ("why" in res) {
      if (res.why === "noStorage") return void toast.error(t("offlineSaveFailed"));
      return void toast.error(t("offlineBlocked", { why: t(`offlineWhy_${res.why}` as PosKey) }));
    }
    toast.success(t("offlineSaved", { number: res.detail.offline?.number ?? "" }));
    setDetail(res.detail);
    onPaid(res.detail);
    setDone({ detail: res.detail, change });
  };

  const confirm = async () => {
    if (!canConfirm) return;
    setBusy(true);
    let order: PosOrderDetail | null = detail;
    try {
      // Most likely no connection: don't keep the guest waiting for the server to time out.
      if (!order && offline?.likely && !offline.why) return keepOffline();
      order ??= await ensureCommitted();
      const body: Record<string, unknown> = { method, close: true };
      // Always the amount on the screen: if the bill grew meanwhile, the rest stays due.
      if (mode === "items") body.itemIds = selected;
      else body.amount = Math.min(amount, orderDue(order));
      if (method === "cash" && cashGiven > amount) body.tendered = cashGiven;
      const same = JSON.stringify([order.id, order.paidTotal, body]);
      if (payId.current?.body !== same) payId.current = { body: same, id: newRequestId() };
      const res = await api<{ payment: WirePayment }>(`/api/orders/${order.id}/pay`, { body: { ...body, requestId: payId.current.id }, app: "pos", signal: timeoutSignal(15_000) });
      const fresh = await api<PosOrderDetail>(`/api/pos/orders/${order.id}`, { app: "pos" });
      setDetail(fresh);
      onPaid(fresh);
      if (orderDue(fresh) === 0) {
        setDone({ detail: fresh, change: res.payment.change });
      } else {
        toast.success(t("partialDone", { amount: money(res.payment.amount), due: money(orderDue(fresh)) }));
        resetStep();
      }
    } catch (e) {
      // The connection went: keep it on the device (paying the order this try made, if it made one).
      if (offline && isConnectionError(e)) keepOffline(order && order.paidTotal === 0 ? order : undefined);
      else toast.error(err(e));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="flex min-h-full flex-col items-center justify-center pb-2 text-center">
        <PaidSlip detail={done.detail} change={done.change} />
        <div className="mt-6 flex w-full gap-2">
          <button type="button" onClick={() => onPrint(done.detail)} className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full border border-line-strong text-sm font-semibold hover:bg-control">
            <Printer className="size-4" aria-hidden />
            {t("printReceipt")}
          </button>
          <button type="button" data-autofocus onClick={() => onDone(done.detail)} className="h-12 flex-1 rounded-full bg-action text-sm font-bold text-white hover:brightness-110">
            {t("newSale")}
          </button>
        </div>
      </div>
    );
  }

  const quick = amount > 0 ? quickCashAmounts(amount) : [];
  const pickMode = (m: Mode) => {
    if (busy) return;
    setMode(m);
    resetStep();
    setFocus(m === "amount" ? "part" : "cash");
  };
  return (
    // Two fixed columns: what is being paid on the start side, the keypad and confirm on the end side.
    // The modal has a fixed height, so switching mode or method never resizes it.
    <div className="grid min-h-full gap-x-6 gap-y-4 md:grid-cols-[minmax(0,1fr)_300px]">
      <div className="flex min-w-0 flex-col">
        {offline?.likely && !detail && (
          <div role="status" data-offline-banner className={cn("flex items-start gap-2 rounded-control px-3 py-2.5 text-[13px] font-semibold", offline.why ? "bg-danger-soft text-danger-ink" : "bg-warning-soft text-warning")}>
            <CloudOff className="mt-px size-4 shrink-0" aria-hidden />
            <span>{offline.why ? t("offlineBlocked", { why: t(`offlineWhy_${offline.why}` as PosKey) }) : t("offlineBanner")}</span>
          </div>
        )}
        <div className="pt-2 text-center">
          <div className="text-[13px] text-ink-3">{mode === "full" ? t("amountDue") : t("remaining")}</div>
          <motion.div key={due} initial={{ scale: 0.96, opacity: 0.6 }} animate={{ scale: 1, opacity: 1 }} className="tabular text-[42px] leading-tight font-bold tracking-tight">
            {money(due)}
          </motion.div>
        </div>

        {!deliveryApp && (
        <Segmented
          label={t("payTitle")}
          size="sm"
          className="mt-3"
          value={mode}
          onChange={pickMode}
          options={[
            { value: "full", label: t("splitFull") },
            { value: "amount", label: t("splitAmount") },
            { value: "items", label: t("splitItems") },
          ]}
        />
        )}

        <div className={cn("mt-3 grid gap-2", deliveryApp ? "grid-cols-1" : "grid-cols-3")} role="group" aria-label={t("payTitle")}>
          {methods.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={method === m}
              onClick={() => {
                setMethod(m);
                setCashText("");
              }}
              className={cn(
                "min-h-12 rounded-control border p-3 text-[15px] font-semibold transition-colors duration-200",
                method === m ? "border-ink bg-ink text-bg" : "border-line-strong text-ink hover:bg-control",
              )}
            >
              {m === "app" && deliveryApp ? t("paidVia", { app: t(deliveryApp) }) : t(m)}
            </button>
          ))}
        </div>
        {deliveryApp && <p className="mt-2 text-center text-[13px] text-ink-3">{t("paidViaHint")}</p>}

        {mode === "amount" && (
          <div className="mt-3 flex items-center gap-2">
            <MoneyField
              label={t("partAmount")}
              value={part}
              placeholder="0"
              active={target === "part"}
              onFocus={() => setFocus("part")}
              onChange={setPart}
              className="flex-1"
            />
            {[2, 3, 4].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => {
                  setPart(String(splitEven(due, n)[0] / 1000));
                  setFocus("part");
                }}
                className="h-14 shrink-0 rounded-control border border-line-strong bg-key px-2.5 text-[13px] font-semibold hover:bg-control-hover"
              >
                {t("splitEven", { n })}
              </button>
            ))}
          </div>
        )}

        {mode === "items" && (
          <div className="mt-3 flex min-h-0 flex-col">
            <p className="mb-2 text-xs text-ink-3">{t("selectItems")}</p>
            {!detail ? (
              <div className="grid h-24 place-items-center text-ink-3">
                <Spinner />
              </div>
            ) : (
              <ul className="no-scrollbar flex max-h-44 min-h-0 flex-col gap-1.5 overflow-y-auto">
                {unpaidItems.map((i) => {
                  const on = selected.includes(i.id);
                  return (
                    <li key={i.id}>
                      <button
                        type="button"
                        aria-pressed={on}
                        onClick={() => setSelected((s) => (on ? s.filter((x) => x !== i.id) : [...s, i.id]))}
                        className={cn(
                          "flex min-h-12 w-full items-center gap-3 rounded-control border px-3 text-start text-sm transition-colors",
                          on ? "border-action bg-action-soft" : "border-line hover:bg-control",
                        )}
                      >
                        <span className={cn("grid size-6 place-items-center rounded-md border", on ? "border-action bg-action text-white" : "border-line-strong")}>
                          {on && <Check className="size-4" strokeWidth={3} aria-hidden />}
                        </span>
                        <span className="tabular font-bold">{i.qty}×</span>
                        <span className="min-w-0 flex-1 truncate">{name(i)}</span>
                        <span className="tabular font-semibold">{money(i.total)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="tabular mt-2 text-end text-sm text-ink-2">{t("selectedTotal", { amount: money(amount) })}</p>
          </div>
        )}

        {method === "cash" && (
          <div className="mt-3">
            <div className="grid grid-cols-4 gap-2">
              {[0, 1, 2, 3].map((i) => {
                const v = quick[i];
                if (v === undefined) return <div key={i} className="min-h-12 rounded-control border border-dashed border-line" aria-hidden />;
                const on = i === 0 ? cashText === "" : cashText !== "" && toFils(cashText) === v;
                return (
                  <motion.button
                    key={`${i}-${v}`}
                    type="button"
                    whileTap={{ scale: 0.92 }}
                    onClick={() => setCashText(i === 0 ? "" : filsToText(v))}
                    className={cn(
                      "tabular min-h-12 rounded-control border border-line-strong px-1.5 py-3 text-sm font-semibold transition-colors",
                      on ? "bg-action-selected" : "bg-key hover:bg-control-hover",
                    )}
                  >
                    {i === 0 ? t("exact") : money(v)}
                  </motion.button>
                );
              })}
            </div>
            <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
              <MoneyField
                label={t("cashReceived")}
                value={cashText}
                placeholder={filsToText(amount) || "0"}
                active={target === "cash"}
                danger={cashShort}
                onFocus={() => setFocus("cash")}
                onChange={setCashText}
              />
              <div className="tabular flex h-14 items-center rounded-control border border-line bg-well px-4 text-[15px] font-bold whitespace-nowrap">
                {t("change", { amount: money(change) })}
              </div>
            </div>
          </div>
        )}

        {detail && detail.payments.length > 0 && (
          <div className="mt-3 rounded-control border border-line px-3 py-2">
            <div className="mb-1 text-xs text-ink-3">{t("paymentsSoFar")}</div>
            {detail.payments.map((p) => (
              <div key={p.id} className="tabular flex justify-between text-sm">
                <span>{t(p.method === "online" ? "payOnline" : p.method)}</span>
                <span>{money(p.amount)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-col md:pt-14">
        <p className="mb-2 min-h-5 text-xs text-ink-3">
          {target ? t("padFor", { field: target === "part" ? t("partAmount") : t("cashReceived") }) : deliveryApp ? t("padIdleApp") : t("padIdle")}
        </p>
        <AmountPad value={target === "part" ? part : cashText} onChange={target === "part" ? setPart : setCashText} disabled={!target} />
        <div className="mt-auto pt-4">
          <motion.button
            type="button"
            whileTap={canConfirm ? { scale: 0.97 } : undefined}
            onClick={confirm}
            disabled={!canConfirm}
            className="tabular flex h-14 w-full items-center justify-center gap-2 rounded-full bg-action text-base font-bold text-white hover:brightness-110 disabled:opacity-50"
          >
            {busy && <Spinner />}
            {mode === "full" ? t("confirmPay") : t("payPart", { amount: money(amount) })}
          </motion.button>
          <button type="button" onClick={onClose} disabled={busy} className="mt-2 min-h-11 w-full text-sm text-ink-3 hover:text-ink">
            {t("cancel")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Typed money field (physical keyboard or the keypad); the highlighted one is where the keypad writes. */
function MoneyField({ label, value, placeholder, active, danger, onFocus, onChange, className }: {
  label: string;
  value: string;
  placeholder: string;
  active: boolean;
  danger?: boolean;
  onFocus: () => void;
  onChange: (v: string) => void;
  className?: string;
}) {
  return (
    <label
      onPointerDown={onFocus}
      className={cn(
        "tabular flex h-14 min-w-0 cursor-text items-center gap-3 rounded-control border bg-well px-4 transition-[border-color,box-shadow]",
        active ? "border-ink ring-2 ring-ink/15" : "border-line-strong",
        danger && "border-danger-ink",
        className,
      )}
    >
      <span className={cn("shrink-0 text-sm", danger ? "text-danger-ink" : "text-ink-3")}>{label}</span>
      <input
        inputMode="decimal"
        autoComplete="off"
        dir="ltr"
        value={value}
        placeholder={placeholder}
        onFocus={onFocus}
        onChange={(e) => onChange(cleanAmountText(e.target.value))}
        className="w-full min-w-0 bg-transparent text-end text-lg font-bold text-ink outline-none placeholder:font-semibold placeholder:text-ink-3"
      />
    </label>
  );
}
