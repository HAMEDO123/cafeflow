"use client";

import { Check, CloudOff, Printer, Search, ShoppingBasket, Undo2, XCircle } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { netLineValues } from "@/server/pos-math";
import { cn } from "@/lib/cn";
import { newRequestId } from "@/lib/request-id";
import { AmountPad, toFils } from "./amount-pad";
import { orderDue } from "./incoming-drawer";
import { businessDateClient, dateTimeText, timeText } from "./lib/format";
import { usePosText } from "./lib/i18n";
import {
  addSale,
  isConnectionError,
  isRefund,
  isSale,
  loadAnyPass,
  localDetail,
  orderNumberText,
  readCache,
  storageWorks,
  writeCache,
  type OfflineOp,
  type OfflineRefund,
} from "./lib/offline";
import { useOfflineQueue } from "./offline-sync";
import type { PosKey } from "@/i18n/dictionaries/pos";
import type { OrderStatus, OrderType, PaymentStatus, PosOrderDetail, PosSession, WireOrder } from "./lib/types";
import { PosModal, useConfirm } from "./overlay";
import { Segmented } from "./segmented";
import { ManagerPinModal, type Approval } from "./shake-pin";

type StatusFilter = "all" | "open" | "paid" | "refunded" | "cancelled";
const OPEN: OrderStatus[] = ["pending", "accepted", "ready", "served"];

const statusTone: Record<OrderStatus, BadgeTone> = {
  pending: "warning",
  accepted: "info",
  ready: "success",
  served: "neutral",
  closed: "neutral",
  cancelled: "danger",
};
const payTone: Record<PaymentStatus, BadgeTone> = { unpaid: "warning", partial: "season", paid: "success", refunded: "danger" };

/** An order as the till shows it, with the refunds it gave offline and hasn't uploaded yet. */
export function withLocalRefunds<T extends PosOrderDetail | WireOrder>(o: T, queue: OfflineOp[]): T {
  const mine = queue.filter((q): q is OfflineRefund => isRefund(q) && q.orderId === o.id);
  if (mine.length === 0) return o;
  const local = !!o.offline && !o.offline.syncedAt;
  const voided = new Set<number>();
  for (const r of mine) {
    for (const id of r.itemIds ?? []) voided.add(id);
    for (const i of r.lineIndexes ?? []) voided.add(local ? -(i + 1) : NaN);
  }
  const refundedTotal = o.refundedTotal + mine.reduce((sum, r) => sum + r.total, 0);
  const items = o.items.map((i) => (voided.has(i.id) ? { ...i, status: "void" as const, paid: false, voidReason: "refunded" } : i));
  const paymentStatus: PaymentStatus = refundedTotal >= o.paidTotal && o.paidTotal > 0 ? "refunded" : o.paymentStatus;
  return { ...o, items, refundedTotal, paymentStatus };
}

/** Sales still on this device, as orders of the given branch and business day. */
function localOrders(queue: OfflineOp[], branchId: number, date: string, taxRate: number): PosOrderDetail[] {
  return queue
    .filter(isSale)
    .filter((s) => s.branchId === branchId)
    .map((s) => localDetail(s, branchId, taxRate))
    .filter((o) => o.businessDate === date)
    .reverse();
}

const listKey = (branchId: number, date: string) => `cafeflow-pos-orders:v1:${branchId}:${date}`;
const detailKey = (id: string) => `cafeflow-pos-order:v1:${id}`;

export function useStatusText() {
  const { t } = usePosText();
  return {
    status: (s: OrderStatus, type?: OrderType) =>
      ({ pending: type === "drive_thru" ? t("statusPendingDrive") : t("statusPending"), accepted: t("statusAccepted"), ready: t("statusReady"), served: t("statusServed"), closed: t("statusClosed"), cancelled: t("statusCancelled") })[s],
    pay: (s: PaymentStatus) => ({ unpaid: t("payUnpaid"), partial: t("payPartial"), paid: t("payPaid"), refunded: t("payRefunded") })[s],
  };
}

export function OrdersView({
  session,
  refreshKey,
  driveOnly,
  onLoadOrder,
  onPrint,
  taxRate,
}: {
  session: PosSession;
  refreshKey: number;
  /** For sales still on this device (their tax line). */
  taxRate: number;
  /** The drive-thru window sees its own orders only; the counter sees all the others. */
  driveOnly: boolean;
  onLoadOrder: (id: string) => void;
  onPrint: (detail: PosOrderDetail) => void;
}) {
  const { t, money, name, locale, err, place } = usePosText();
  const toast = useToast();
  const st = useStatusText();
  const [date, setDate] = useState(() => businessDateClient());
  const [serverOrders, setOrders] = useState<WireOrder[]>([]);
  const [loading, setLoading] = useState(true);
  /** The connection is down: showing the last copy kept on this device. */
  const [stale, setStale] = useState(false);
  const queue = useOfflineQueue();
  /** As the server (or this device, for its own offline sales) has them, before offline refunds. */
  const raw = useMemo(() => {
    const local = localOrders(queue, session.branchId, date, taxRate);
    const ids = new Set(local.map((o) => o.id));
    return [...local, ...serverOrders.filter((o) => !ids.has(o.id))];
  }, [serverOrders, queue, session.branchId, date, taxRate]);
  const orders = useMemo(() => raw.map((o) => withLocalRefunds(o, queue)), [raw, queue]);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [source, setSource] = useState<"all" | "qr" | "pos">("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const asked = useRef(date);
  const load = useCallback(async () => {
    asked.current = date;
    try {
      const list = await api<WireOrder[]>(`/api/orders?status=all&date=${date}&limit=1000`, { app: "pos" });
      if (asked.current === date) {
        // a slower answer for another day is ignored
        setOrders(list);
        setStale(false);
        if (date === businessDateClient()) writeCache(listKey(session.branchId, date), list.slice(0, 400));
      }
    } catch (e) {
      if (asked.current !== date) return;
      const kept = isConnectionError(e) ? readCache<WireOrder[]>(listKey(session.branchId, date)) : null;
      if (isConnectionError(e)) {
        setStale(true);
        if (kept) setOrders(kept);
      } else toast.error(err(e));
    } finally {
      setLoading(false);
    }
  }, [date, toast, err, session.branchId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase().replace(/^#/, "");
    return orders.filter((o) => {
      if ((o.type === "drive_thru") !== driveOnly) return false;
      if (source !== "all" && o.source !== source) return false;
      if (filter === "open" && !OPEN.includes(o.status)) return false;
      if (filter === "paid" && o.paymentStatus !== "paid") return false;
      if (filter === "refunded" && o.refundedTotal <= 0) return false;
      if (filter === "cancelled" && o.status !== "cancelled") return false;
      if (!needle) return true;
      if (String(o.number) === needle || o.offline?.number.toLowerCase() === needle || o.tableLabel?.toLowerCase() === needle || o.externalRef?.toLowerCase() === needle.replace(/^#/, "") || o.guestName?.toLowerCase().includes(needle)) return true;
      return o.items.some((i) => i.nameAr.toLowerCase().includes(needle) || i.nameEn.toLowerCase().includes(needle));
    });
  }, [orders, q, filter, source, driveOnly]);

  return (
    <div className="flex min-h-0 flex-1">
      <section className="flex w-[420px] shrink-0 flex-col border-e border-line" aria-label={t("ordersTitle")}>
        <div className="flex flex-col gap-2.5 p-4 pb-3">
          <div className="flex items-center gap-2">
            <h1 className="flex-1 text-lg font-bold">{t("ordersTitle")}</h1>
            <label className="sr-only" htmlFor="orders-date">
              {t("date")}
            </label>
            <input
              id="orders-date"
              type="date"
              value={date}
              max={businessDateClient()}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              className="h-10 rounded-control border border-line-strong bg-field px-2 text-sm text-ink"
            />
          </div>
          <div className="flex items-center gap-2 rounded-control border border-line bg-field px-3">
            <Search className="size-4 text-ink-3" aria-hidden />
            <label htmlFor="orders-q" className="sr-only">
              {t("searchOrders")}
            </label>
            <input
              id="orders-q"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("searchOrders")}
              className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-ink-3"
            />
          </div>
          <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
            {(["all", "open", "paid", "refunded", "cancelled"] as StatusFilter[]).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
                className={cn(
                  "h-9 shrink-0 rounded-full border px-3 text-xs font-semibold transition-colors",
                  filter === f ? "border-season bg-season text-white" : "border-line-2 text-ink-2 hover:text-ink",
                )}
              >
                {t(({ all: "filterAll", open: "filterOpen", paid: "filterPaid", refunded: "filterRefunded", cancelled: "filterCancelled" } as const)[f])}
              </button>
            ))}
          </div>
          <Segmented
            label={t("sourceAll")}
            size="sm"
            value={source}
            onChange={setSource}
            options={[
              { value: "all", label: t("sourceAll") },
              { value: "qr", label: t("sourceQr") },
              { value: "pos", label: t("sourcePos") },
            ]}
          />
        </div>
        {stale && (
          <p role="status" data-orders-stale className="mx-3 mb-2 flex items-center gap-2 rounded-control bg-warning-soft px-3 py-2 text-xs font-semibold text-warning">
            <CloudOff className="size-4 shrink-0" aria-hidden />
            {t("offlineCachedList")}
          </p>
        )}
        <ul className="no-scrollbar flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-3 pb-3">
          {loading && (
            <li className="grid h-24 place-items-center text-ink-3">
              <Spinner />
            </li>
          )}
          {!loading && shown.length === 0 && <li className="py-10 text-center text-sm text-ink-3">{t("noOrders")}</li>}
          {shown.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                aria-pressed={selectedId === o.id}
                onClick={() => setSelectedId(o.id)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-card border px-3 py-2.5 text-start transition-colors",
                  selectedId === o.id ? "border-line-strong bg-control" : "border-line bg-surface hover:border-line-strong",
                )}
              >
                <span className={cn("tabular grid size-11 shrink-0 place-items-center rounded-control text-sm font-bold", o.offline ? "bg-warning-soft text-warning" : "bg-chip")} title={o.offline ? t("offlineBadge", { number: o.offline.number }) : undefined}>
                  #{orderNumberText(o)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-sm font-semibold">
                    {place(o)}
                    <span className="text-[11px] font-normal text-ink-3">· {o.deliveryApp ? `${t(o.deliveryApp)} #${o.externalRef ?? ""}` : o.source === "qr" ? "QR" : t("sourcePos")} · {timeText(o.createdAt, locale)}</span>
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-ink-3">{o.items.filter((i) => i.status !== "void").map((i) => `${i.qty}× ${name(i)}`).join(" · ") || "—"}</span>
                </span>
                <span className="flex flex-col items-end gap-1">
                  <span className="tabular text-sm font-bold">{money(o.total)}</span>
                  <span className="flex gap-1">
                    <Badge tone={statusTone[o.status]}>{st.status(o.status, o.type)}</Badge>
                    {o.status !== "cancelled" && <Badge tone={payTone[o.paymentStatus]}>{st.pay(o.paymentStatus)}</Badge>}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="min-w-0 flex-1 overflow-y-auto">
        {selectedId ? (
          <OrderDetailPanel
            key={selectedId}
            id={selectedId}
            listed={raw.find((o) => o.id === selectedId) ?? null}
            session={session}
            refreshKey={refreshKey}
            onChanged={load}
            onLoadOrder={onLoadOrder}
            onPrint={onPrint}
          />
        ) : (
          <div className="grid h-full place-items-center text-sm text-ink-3">{t("selectOrder")}</div>
        )}
      </section>
    </div>
  );
}

function OrderDetailPanel({
  id,
  listed,
  session,
  refreshKey,
  onChanged,
  onLoadOrder,
  onPrint,
}: {
  id: string;
  /** The order as the list has it: shown when there is no connection and no kept copy of the full order. */
  listed: WireOrder | null;
  session: PosSession;
  refreshKey: number;
  onChanged: () => void;
  onLoadOrder: (id: string) => void;
  onPrint: (detail: PosOrderDetail) => void;
}) {
  const { t, money, neg, name, locale, err, place } = usePosText();
  const st = useStatusText();
  const toast = useToast();
  const [fetched, setOrder] = useState<PosOrderDetail | null>(null);
  const queue = useOfflineQueue();
  const order = useMemo(() => (fetched ? withLocalRefunds(fetched, queue) : null), [fetched, queue]);
  const [selected, setSelected] = useState<number[]>([]);
  const [refund, setRefund] = useState<{ itemIds: number[] | null } | null>(null);
  const [cancelPin, setCancelPin] = useState(false);
  const confirmer = useConfirm();

  const listedRef = useRef(listed);
  listedRef.current = listed;
  const load = useCallback(async () => {
    // A sale still on this device: the server doesn't have it yet.
    const l = listedRef.current;
    if (l?.offline && !l.offline.syncedAt && "payments" in l) return setOrder(l as PosOrderDetail);
    try {
      const fresh = await api<PosOrderDetail>(`/api/pos/orders/${id}`, { app: "pos" });
      setOrder(fresh);
      writeCache(detailKey(id), fresh);
    } catch (e) {
      if (!isConnectionError(e)) return void toast.error(err(e));
      // No connection: the copy kept when it was last opened, or what the list knows about it.
      const kept = readCache<PosOrderDetail>(detailKey(id));
      if (kept) setOrder(kept);
      else if (l) setOrder({ ...l, payments: [], refunds: [], discountBreakdown: null });
      else toast.error(err(e));
    }
  }, [id, toast, err]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (!order) {
    return (
      <div className="grid h-full place-items-center text-ink-3">
        <Spinner />
      </div>
    );
  }

  const refundable = order.items.filter((i) => i.paid && i.status !== "void");
  const selectedSum = refundValue(order, refundable.filter((i) => selected.includes(i.id)).map((i) => i.id));
  const net = order.paidTotal - order.refundedTotal;
  const isOpen = OPEN.includes(order.status);
  const lineDisc = new Map((order.discountBreakdown?.lines ?? []).map((l) => [l.itemId, l.amount]));

  const cancel = async () => {
    if (!(await confirmer.ask({ title: t("cancelConfirm", { order: t("orderN", { number: order.number }) }), confirmLabel: t("cancelOrder"), danger: true }))) return;
    await doCancel();
  };
  // Cancelling accepted items needs a manager's PIN (like voiding one).
  const doCancel = async (approval?: Approval) => {
    try {
      await api(`/api/orders/${order.id}/status`, { body: { status: "cancelled", approval: approval?.token ?? null }, app: "pos" });
      toast.success(approval ? `${t("cancelled")} · ${t("approvedBy", { name: approval.managerName })}` : t("cancelled"));
      await load();
      onChanged();
    } catch (e) {
      if (!approval && e instanceof ApiError && e.code === "approval_required") return setCancelPin(true);
      toast.error(err(e));
    }
  };

  return (
    <motion.div key={order.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mx-auto flex max-w-2xl flex-col gap-4 p-5">
      <header className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-2xl font-bold">
            {t("orderN", { number: orderNumberText(order) })} · {place(order)}
          </h2>
          {order.offline && (
            <p className="mt-0.5 flex items-center gap-1.5 text-xs font-semibold text-warning" data-offline-order>
              <CloudOff className="size-3.5" aria-hidden />
              {order.offline.syncedAt ? t("offlineBadge", { number: order.offline.number }) : t("offlineSlipNote")}
            </p>
          )}
          <p className="text-sm text-ink-3">
            {order.deliveryApp ? `${t(order.deliveryApp)} #${order.externalRef ?? ""}` : order.source === "qr" ? "QR" : t("sourcePos")} · <bdi dir="ltr">{dateTimeText(order.createdAt)}</bdi>
          </p>
        </div>
        <Badge size="md" tone={statusTone[order.status]}>
          {st.status(order.status, order.type)}
        </Badge>
        {order.status !== "cancelled" && (
          <Badge size="md" tone={payTone[order.paymentStatus]}>
            {st.pay(order.paymentStatus)}
          </Badge>
        )}
      </header>

      {(order.approvalIssues ?? []).map((a, i) => (
        <p key={i} role="alert" data-approval-issue className="rounded-tile border border-danger/40 bg-danger-soft px-4 py-3 text-sm font-bold text-danger-ink">
          {t("approvalIssue", { action: t(a.action === "refund" ? "approvalIssueRefund" : "approvalIssueDiscount"), amount: money(a.amount) })}
        </p>
      ))}

      {order.note && (
        <p data-order-note className="rounded-tile border border-season-line bg-season-soft px-4 py-3 text-[15px] font-bold text-season-ink">
          <span className="me-1.5 text-xs font-semibold opacity-80">{t("guestNote")}:</span>
          <bdi>{order.note}</bdi>
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <ActionBtn icon={<Printer className="size-4" aria-hidden />} label={t("printReceipt")} onClick={() => onPrint(order)} />
        {isOpen && order.status !== "pending" && <ActionBtn icon={<ShoppingBasket className="size-4" aria-hidden />} label={t("loadOrder")} onClick={() => onLoadOrder(order.id)} primary />}
        {net > 0 && <ActionBtn icon={<Undo2 className="size-4" aria-hidden />} label={t("refundAmount")} onClick={() => setRefund({ itemIds: null })} />}
        {isOpen && net <= 0 && <ActionBtn icon={<XCircle className="size-4" aria-hidden />} label={t("cancelOrder")} onClick={cancel} danger />}
      </div>

      <section className="rounded-tile border border-line bg-surface">
        <h3 className="flex items-center justify-between border-b border-line px-4 py-3 text-sm font-bold">
          {t("items")}
          {refundable.length > 0 && <span className="text-xs font-normal text-ink-3">{t("selectToRefund")}</span>}
        </h3>
        <ul className="divide-y divide-line">
          {order.items.map((i) => {
            const can = i.paid && i.status !== "void";
            const on = selected.includes(i.id);
            const voided = i.status === "void";
            const meta = [i.size ? name(i.size) : "", ...i.options.filter((o) => o.price > 0).map((o) => name(o)), i.note ?? ""].filter(Boolean).join(" · ");
            return (
              <li key={i.id}>
                <button
                  type="button"
                  disabled={!can}
                  aria-pressed={can ? on : undefined}
                  onClick={() => setSelected((s) => (on ? s.filter((x) => x !== i.id) : [...s, i.id]))}
                  className={cn("flex min-h-13 w-full items-center gap-3 px-4 py-2.5 text-start", can && "hover:bg-control", on && "bg-danger-soft")}
                >
                  <span className={cn("grid size-6 shrink-0 place-items-center rounded-md border", !can && "invisible", on ? "border-danger bg-danger text-white" : "border-line-strong")}>
                    {on && <Check className="size-4" strokeWidth={3} aria-hidden />}
                  </span>
                  <span className="tabular font-bold">{i.qty}×</span>
                  <span className={cn("min-w-0 flex-1", voided && "text-ink-3 line-through")}>
                    <span className="block truncate text-sm font-semibold">{name(i)}</span>
                    {meta && <span className="block truncate text-xs text-ink-3">{meta}</span>}
                  </span>
                  {voided && <Badge tone="danger">{i.voidReason === "refunded" ? t("refundedItem") : t("voidedItem")}</Badge>}
                  {(lineDisc.get(i.id) ?? 0) > 0 && <span className="tabular text-xs text-season-ink">{neg(lineDisc.get(i.id)!)}</span>}
                  <span className={cn("tabular text-sm font-semibold", voided && "text-ink-3 line-through")}>{money(i.total)}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <AnimatePresence>
          {selected.length > 0 && (
            <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="border-t border-line p-3">
              <button
                type="button"
                onClick={() => setRefund({ itemIds: selected })}
                className="tabular flex h-12 w-full items-center justify-center gap-2 rounded-full bg-danger text-sm font-bold text-white hover:brightness-110"
              >
                <Undo2 className="size-4" aria-hidden />
                {t("refundItems", { amount: money(Math.min(selectedSum, net)) })}
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      <section className="tabular flex flex-col gap-1 rounded-tile border border-line bg-surface px-4 py-3 text-sm">
        <Row label={t("subtotal")} value={money(order.subtotal)} />
        {order.discount > 0 && <Row label={t("discount")} value={neg(order.discount)} />}
        <Row label={t("total")} value={money(order.total)} strong />
        <Row label={t("taxIncluded", { rate: 8 })} value={money(order.tax)} muted />
        <Row label={t("paid")} value={money(order.paidTotal)} />
        {order.refundedTotal > 0 && <Row label={t("refunded")} value={neg(order.refundedTotal)} />}
        {orderDue(order) > 0 && order.status !== "cancelled" && <Row label={t("remaining")} value={money(orderDue(order))} strong />}
      </section>

      {order.payments.length > 0 && (
        <section className="rounded-tile border border-line bg-surface px-4 py-3">
          <h3 className="mb-2 text-sm font-bold">{t("payments")}</h3>
          {order.payments.map((p) => (
            <div key={p.id} className="tabular flex justify-between py-1 text-sm">
              <span>
                {t(p.method === "online" ? "payOnline" : p.method)} · <span className="text-ink-3">{timeText(p.createdAt, locale)}</span>
                {p.change > 0 && <span className="text-ink-3"> · {t("changeGiven", { amount: money(p.change) })}</span>}
                {(p.tip ?? 0) > 0 && <span className="text-ink-3"> · {t("tipN", { amount: money(p.tip ?? 0) })}</span>}
              </span>
              <span className="font-semibold">{money(p.amount)}</span>
            </div>
          ))}
        </section>
      )}
      {order.refunds.length > 0 && (
        <section className="rounded-tile border border-line bg-surface px-4 py-3">
          <h3 className="mb-2 text-sm font-bold">{t("refunds")}</h3>
          {order.refunds.map((r) => (
            <div key={r.id} className="tabular flex justify-between py-1 text-sm">
              <span>
                {timeText(r.createdAt, locale)}
                {r.reason && <span className="text-ink-3"> · {r.reason}</span>}
              </span>
              <span className="font-semibold text-danger-ink">{neg(r.amount)}</span>
            </div>
          ))}
        </section>
      )}

      {confirmer.node}
      <RefundModal
        open={!!refund}
        order={order}
        itemIds={refund?.itemIds ?? null}
        session={session}
        onClose={() => setRefund(null)}
        onDone={async (detail) => {
          setRefund(null);
          setSelected([]);
          if (detail) setOrder(detail); // null: kept offline, the queue shows it
          onChanged();
        }}
      />
      <ManagerPinModal
        open={cancelPin}
        action="void"
        onClose={() => setCancelPin(false)}
        onApproved={(a) => {
          setCancelPin(false);
          void doCancel(a);
        }}
      />
    </motion.div>
  );
}

function Row({ label, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <div className={cn("flex justify-between", strong && "text-base font-bold", muted && "text-ink-3")}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

function ActionBtn({ icon, label, onClick, primary, danger }: { icon: React.ReactNode; label: string; onClick: () => void; primary?: boolean; danger?: boolean }) {
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.96 }}
      onClick={onClick}
      className={cn(
        "flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold",
        primary ? "border-action bg-action" : danger ? "border-danger/50 text-danger-ink hover:bg-danger-soft" : "border-line-strong hover:bg-control",
      )}
    >
      {icon}
      {label}
    </motion.button>
  );
}

/** What items are worth after their discounts (same maths as the server). */
function refundValue(order: PosOrderDetail, ids: number[]): number {
  const live = order.items.filter((i) => i.status !== "void").map((i) => ({ key: i.id, total: i.total }));
  const lines = new Map((order.discountBreakdown?.lines ?? []).map((l) => [l.itemId, l.amount]));
  const orderPart = order.discountBreakdown ? (order.discountBreakdown.orderDiscount?.amount ?? 0) : order.discount;
  const values = netLineValues(live, lines, orderPart);
  return ids.reduce((s, id) => s + (values.get(id) ?? 0), 0);
}

/** Confirms a refund (items or an amount) with an optional reason; asks for manager approval when needed. */
function RefundModal({
  open,
  order,
  itemIds,
  session,
  onClose,
  onDone,
}: {
  open: boolean;
  order: PosOrderDetail;
  itemIds: number[] | null;
  session: PosSession;
  onClose: () => void;
  /** The fresh order, or null when the refund was kept on the device. */
  onDone: (detail: PosOrderDetail | null) => void;
}) {
  const { t, money, neg, err } = usePosText();
  const toast = useToast();
  const [amountText, setAmountText] = useState("");
  const [reason, setReason] = useState("");
  const [needPin, setNeedPin] = useState(false);
  const [busy, setBusy] = useState(false);
  const net = order.paidTotal - order.refundedTotal;
  const itemsSum = refundValue(order, itemIds ?? []);
  const amount = itemIds ? Math.min(itemsSum, net) : Math.min(toFils(amountText), net);
  const isManager = session.role === "manager" || session.role === "owner";

  useEffect(() => {
    if (open) {
      setAmountText("");
      setReason("");
    }
  }, [open]);

  /** No connection (or a sale the server doesn't have yet): keep the refund on this till; it uploads by itself. */
  const keepOffline = (approval?: Approval) => {
    const pass = loadAnyPass(session.branchId, session.staffId);
    if (!pass) return void toast.error(t("offlineBlocked", { why: t("offlineWhy_noPass" as PosKey) }));
    if (!storageWorks()) return void toast.error(t("offlineSaveFailed"));
    const local = !!order.offline && !order.offline.syncedAt;
    const op: OfflineRefund = {
      kind: "refund",
      clientId: newRequestId(),
      orderId: order.id,
      // Items of a sale still on the device have no server ids yet: they go by position.
      ...(itemIds ? (local ? { lineIndexes: itemIds.map((id) => -id - 1) } : { itemIds }) : { amount }),
      total: amount,
      reason: reason.trim() || null,
      at: new Date().toISOString(),
      approval: isManager ? null : approval?.offlinePin ? { pin: approval.offlinePin } : approval?.token ? { token: approval.token } : null,
      pass: pass.token,
      branchId: session.branchId,
      staffId: session.staffId,
      staffName: session.name,
      state: "waiting",
      tries: 0,
    };
    if (!addSale(op)) return void toast.error(t("offlineSaveFailed"));
    toast.success(t("offlineRefundSaved", { amount: money(amount) }));
    onDone(null);
  };

  const submit = async (approval?: Approval) => {
    // A PIN typed offline, or a sale only this till has: nothing to ask the server now.
    if (approval?.offlinePin || (order.offline && !order.offline.syncedAt)) return keepOffline(approval);
    setBusy(true);
    try {
      const body = { ...(itemIds ? { itemIds } : { amount }), requestId: newRequestId(), reason: reason.trim() || null, approval: approval?.token ?? null };
      const res = await api<{ detail: PosOrderDetail; refunds: { amount: number }[] }>(`/api/pos/orders/${order.id}/refund`, { body, app: "pos" });
      toast.success(t("refundDone", { amount: money(res.refunds.reduce((s, r) => s + r.amount, 0)) }));
      onDone(res.detail);
    } catch (e) {
      if (isConnectionError(e)) keepOffline(approval);
      else toast.error(err(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PosModal open={open && !needPin} onClose={onClose} title={t("refundTitle")} width={440}>
        <div className="flex flex-col gap-3">
          <div className="tabular rounded-control border border-line bg-well px-4 py-3 text-center text-3xl font-bold text-danger-ink">{neg(amount)}</div>
          {!itemIds && <AmountPad value={amountText} onChange={setAmountText} />}
          <label htmlFor="refund-reason" className="text-sm font-semibold text-ink-2">
            {t("refundReason")}
          </label>
          <input
            id="refund-reason"
            value={reason}
            maxLength={200}
            onChange={(e) => setReason(e.target.value)}
            className="h-12 rounded-control border border-line bg-field-2 px-3.5 text-[15px] outline-none focus:border-line-strong"
          />
          <button
            type="button"
            disabled={(itemIds ? itemIds.length === 0 : amount <= 0) || busy}
            onClick={() => (isManager ? submit() : setNeedPin(true))}
            className="flex h-13 items-center justify-center gap-2 rounded-full bg-danger text-base font-bold text-white hover:brightness-110 disabled:opacity-50"
          >
            {busy && <Spinner />}
            {t("confirm")}
          </button>
        </div>
      </PosModal>
      <ManagerPinModal
        open={open && needPin}
        action="refund"
        onClose={() => setNeedPin(false)}
        onApproved={(a) => {
          setNeedPin(false);
          void submit(a);
        }}
      />
    </>
  );
}
