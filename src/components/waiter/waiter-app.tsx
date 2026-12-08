"use client";

import type { Role } from "@/lib/portals";
import { Hand, Receipt } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LocaleToggle } from "@/components/ui/locale-toggle";
import { Money } from "@/components/ui/money";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { useToast } from "@/components/ui/toast";
import { errorMessage, errorsDict } from "@/i18n/dictionaries/errors";
import { waiterDict } from "@/i18n/dictionaries/waiter";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { useBranch } from "@/lib/use-branch";
import { useEventStream, type StreamEvent } from "@/lib/use-event-stream";
import type { OpenCall } from "@/server/calls";
import type { OrderWithItems } from "@/server/orders";
import type { TableStatus } from "@/server/tables";
import { MyRequestsButton, useMyRequests } from "@/components/hr/my-requests";
import { chimeReady, playChime, unlockChime } from "./chime";
import { TableSheet } from "./table-sheet";
import { tableState, tableUnpaid, TABLE_STATE_STYLE, timeAgo, type TableState } from "./waiter-model";

export type WaiterSession = { name: string; role: Role; branch: { id: number; nameAr: string; nameEn: string } };

type Data = { tables: TableStatus[]; orders: OrderWithItems[]; calls: OpenCall[] };

export type PendingRound = { order: OrderWithItems; round: number; items: OrderWithItems["items"]; createdAt: string; total: number };

function pendingRoundsOf(orders: OrderWithItems[]): PendingRound[] {
  const out: PendingRound[] = [];
  for (const order of orders) {
    if (order.type === "drive_thru") continue; // the cashier's
    const byRound = new Map<number, OrderWithItems["items"]>();
    for (const item of order.items) if (item.status === "pending") byRound.set(item.addedRound, [...(byRound.get(item.addedRound) ?? []), item]);
    for (const [round, items] of byRound) {
      const createdAt = items.map((i) => String(i.createdAt)).sort()[0];
      out.push({ order, round, items, createdAt, total: items.reduce((s, i) => s + i.total, 0) });
    }
  }
  return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/** Live waiter board: incoming QR orders and calls, and the tables grid. */
export function WaiterApp({ session, initial }: { session: WaiterSession; initial: Data }) {
  const t = useT(waiterDict);
  const te = useT(errorsDict);
  useBranch("waiter", session.branch.id);
  const { locale } = useLocale();
  const toast = useToast();
  const router = useRouter();
  const [data, setData] = useState<Data>(initial);
  const [tab, setTab] = useState<"incoming" | "tables">("incoming");
  const [openTableId, setOpenTableId] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Sound is always on, but browsers need one tap on the page first: show a bar until then.
  const [audioReady, setAudioReady] = useState(true);
  useEffect(() => setAudioReady(chimeReady()), []);
  const [now, setNow] = useState(() => Date.now());
  const seen = useRef<Set<string>>(new Set([...pendingRoundsOf(initial.orders).map((r) => `${r.order.id}:${r.round}`), ...initial.calls.map((c) => `c${c.id}`)]));

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const signOut = useCallback(async () => {
    await api("/api/auth/logout", { body: { app: "waiter" } }).catch(() => {});
    router.refresh();
  }, [router]);

  const refetch = useCallback(async () => {
    try {
      const [tables, orders, calls] = await Promise.all([
        api<TableStatus[]>("/api/tables", { app: "waiter" }),
        api<OrderWithItems[]>("/api/orders?status=open", { app: "waiter" }),
        api<OpenCall[]>("/api/calls", { app: "waiter" }),
      ]);
      // Announce what's new since the last fetch: sound + toast.
      const rounds = pendingRoundsOf(orders);
      const fresh = rounds.filter((r) => !seen.current.has(`${r.order.id}:${r.round}`));
      const freshCalls = calls.filter((c) => !seen.current.has(`c${c.id}`));
      for (const r of fresh) seen.current.add(`${r.order.id}:${r.round}`);
      for (const c of freshCalls) seen.current.add(`c${c.id}`);
      if (fresh.length || freshCalls.length) {
        // Most urgent first: someone calling the waiter, then a bill request, then a new order.
        const kind = freshCalls.some((c) => c.kind === "waiter") ? "call" : freshCalls.length ? "bill" : "order";
        playChime(kind); // sound is always on for the waiter
        const first = freshCalls[0];
        if (first) toast.info(first.kind === "bill" ? t("newBillToast", { label: first.tableLabel }) : t("newCallToast", { label: first.tableLabel }));
        else if (fresh[0]) toast.info(t("newOrderToast", { label: fresh[0].order.tableLabel ?? "" }));
      }
      setData({ tables, orders, calls });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) router.refresh();
    }
  }, [router, t, toast]);

  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const schedule = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(refetch, 100);
  }, [refetch]);

  // A table finished paying: tell the waiter (own sound) so they know it can be cleared once the guests leave.
  const tablesRef = useRef(data.tables);
  tablesRef.current = data.tables;
  const paidSeen = useRef(new Set<string>());
  const onPaid = useCallback(
    (e: StreamEvent) => {
      if (e.paymentStatus !== "paid" || typeof e.tableId !== "number" || typeof e.orderId !== "string") return;
      if (paidSeen.current.has(e.orderId)) return;
      paidSeen.current.add(e.orderId);
      const label = tablesRef.current.find((x) => x.id === e.tableId)?.label ?? String(e.tableId);
      playChime("paid");
      toast.success(t("paidToast", { label }));
    },
    [t, toast],
  );

  const requests = useMyRequests("waiter");
  const stream = useEventStream("/api/stream?app=waiter", {
    onEvent: (e) => {
      if (e.type === "hr.request") return requests.onEvent();
      if (e.type === "menu.updated") return;
      if (e.type === "order.paid") onPaid(e);
      schedule();
    },
    onReconnect: refetch,
  });

  const rounds = useMemo(() => pendingRoundsOf(data.orders), [data.orders]);
  const urgentCount = rounds.length + data.calls.length;

  const act = async (key: string, fn: () => Promise<unknown>, success: string) => {
    setBusy(key);
    try {
      await fn();
      toast.success(success);
      await refetch();
      return true;
    } catch (err) {
      toast.error(errorMessage(te, err));
      await refetch();
      return false;
    } finally {
      setBusy(null);
    }
  };

  const accept = (r: PendingRound) => act(`a${r.order.id}:${r.round}`, () => api(`/api/orders/${r.order.id}/rounds/${r.round}/accept`, { method: "POST", app: "waiter" }), t("accepted"));
  const reject = (r: PendingRound, reason?: string) =>
    act(`r${r.order.id}:${r.round}`, () => api(`/api/orders/${r.order.id}/rounds/${r.round}/reject`, { body: { reason: reason || null }, app: "waiter" }), t("rejected"));
  const doneCall = (c: OpenCall) => act(`c${c.id}`, () => api(`/api/calls/${c.id}/done`, { method: "POST", app: "waiter" }), t("callDone"));

  const openTable = data.tables.find((x) => x.id === openTableId) ?? null;
  const liveOrder = openTable?.order ? (data.orders.find((o) => o.id === openTable.order!.id) ?? null) : null;
  // A held table whose order is already paid and closed: load that order so the waiter still sees it.
  const pastId = openTable && !openTable.order ? openTable.lastOrderId : null;
  const [pastOrder, setPastOrder] = useState<OrderWithItems | null>(null);
  useEffect(() => {
    if (!pastId) return setPastOrder(null);
    let cancelled = false;
    api<OrderWithItems>(`/api/orders/${pastId}`, { app: "waiter" })
      .then((o) => !cancelled && setPastOrder(o))
      .catch(() => !cancelled && setPastOrder(null));
    return () => {
      cancelled = true;
    };
  }, [pastId]);
  const openOrder = liveOrder ?? (pastOrder && pastOrder.id === pastId ? pastOrder : null);

  return (
    <div
      className="mx-auto min-h-dvh max-w-[640px] pb-[max(24px,env(safe-area-inset-bottom))]"
      onPointerDown={() => {
        unlockChime();
        // resume() settles a moment after the tap
        setTimeout(() => setAudioReady(chimeReady()), 150);
      }}
    >
      {!audioReady && (
        <button type="button" className="flex w-full items-center justify-center gap-2 bg-season px-4 py-2.5 text-[14px] font-bold text-white">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M11 5 6 9H3v6h3l5 4z" />
            <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
          </svg>
          {t("tapForSound")}
        </button>
      )}
      <header className="sticky top-0 z-30 border-b border-line bg-bg/95 px-4 pt-[max(12px,env(safe-area-inset-top))] pb-3 backdrop-blur">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/cafeflow-icon-512.png" alt="CafeFlow" className="size-10 rounded-[10px]" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-bold">{session.name}</p>
            <p className="flex items-center gap-1.5 text-[12px] text-ink-3">
              <span className={cn("size-2 shrink-0 rounded-full", stream === "open" ? "animate-pulse bg-[#3ddc84]" : "bg-warning")} aria-hidden />
              <span className="truncate">
                {stream === "open" ? t("live") : t("reconnecting")} · {pick(session.branch, "name", locale)}
              </span>
            </p>
          </div>
          <MyRequestsButton onClick={requests.open} unseen={requests.unseen} className="size-11 border border-line bg-field text-ink-2" />
          <LocaleToggle />
          <ThemeToggle />
          <button type="button" onClick={signOut} aria-label={t("logout")} className="grid size-11 place-items-center rounded-full border border-line bg-field text-ink-2">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="rtl:-scale-x-100" aria-hidden>
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
            </svg>
          </button>
        </div>

        <div role="tablist" className="relative mt-3 grid grid-cols-2 rounded-[14px] border border-line bg-field p-1">
          {(["incoming", "tables"] as const).map((k) => (
            <button
              key={k}
              role="tab"
              type="button"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={cn("relative flex min-h-11 items-center justify-center gap-2 rounded-[10px] text-[14px] font-semibold transition-colors", tab === k ? "text-invert-ink" : "text-ink-2")}
            >
              {tab === k && <motion.span layoutId="waiter-tab" className="absolute inset-0 rounded-[10px] bg-invert shadow-thumb" transition={spring.thumb} />}
              <span className="relative">{k === "incoming" ? t("tabIncoming") : t("tabTables")}</span>
              {k === "incoming" && urgentCount > 0 && (
                <motion.span
                  key={urgentCount}
                  initial={{ scale: 1.5 }}
                  animate={{ scale: 1 }}
                  transition={spring.pop}
                  className="relative grid h-[22px] min-w-[22px] place-items-center rounded-full bg-season px-1.5 text-[12px] font-bold text-white"
                >
                  <span className="absolute inset-0 animate-ping rounded-full bg-season opacity-50" aria-hidden />
                  <span className="relative tabular">{urgentCount}</span>
                </motion.span>
              )}
            </button>
          ))}
        </div>
      </header>
      {requests.sheet}

      {tab === "incoming" ? (
        <section className="flex flex-col gap-3 px-4 pt-4" aria-live="polite">
          <AnimatePresence initial={false}>
            {data.calls.map((c) => (
              <motion.article
                key={`c${c.id}`}
                layout
                initial={{ opacity: 0, y: -40, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, x: 80, transition: { duration: 0.2 } }}
                transition={spring.sheet}
                className="relative flex items-center gap-3 overflow-hidden rounded-tile border border-danger/50 bg-danger-surface p-3.5"
              >
                <span className="absolute inset-y-0 start-0 w-1 bg-danger" aria-hidden />
                <span className="relative grid size-11 shrink-0 place-items-center rounded-full bg-danger/20 text-danger-ink">
                  <span className="absolute inset-0 animate-ping rounded-full bg-danger/25" aria-hidden />
                  {c.kind === "bill" ? (
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
                      <path d="M9 8h6M9 12h6" />
                    </svg>
                  ) : (
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                      <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                      <path d="M10 21a2 2 0 0 0 4 0" />
                    </svg>
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[17px] font-bold">{t("tableN", { label: c.tableLabel })}</p>
                  <p className="text-[13px] text-danger-ink-2">
                    {c.kind === "bill" ? t("callBill") : t("callWaiter")} · {timeAgo(t, c.createdAt, now)}
                  </p>
                </div>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.94 }}
                  disabled={busy === `c${c.id}`}
                  onClick={() => doneCall(c)}
                  className="h-12 rounded-full bg-invert px-5 text-[15px] font-bold text-invert-ink disabled:opacity-60"
                >
                  {t("done")}
                </motion.button>
              </motion.article>
            ))}
            {rounds.map((r) => (
              <RoundCard
                key={`${r.order.id}:${r.round}`}
                r={r}
                now={now}
                busy={busy}
                onAccept={() => accept(r)}
                onReject={(reason) => reject(r, reason)}
                onOpen={() => r.order.tableId && setOpenTableId(r.order.tableId)}
              />
            ))}
          </AnimatePresence>
          {urgentCount === 0 && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-col items-center gap-2 py-16 text-center">
              <span className="grid size-16 place-items-center rounded-full border border-line bg-surface text-ink-3">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </span>
              <p className="mt-2 text-[17px] font-bold">{t("nothingNew")}</p>
              <p className="text-[14px] text-ink-2">{t("nothingNewHint")}</p>
            </motion.div>
          )}
          <TablesGrid tables={data.tables} onOpen={setOpenTableId} compact />
        </section>
      ) : (
        <section className="px-4 pt-4">
          <Legend />
          <TablesGrid tables={data.tables} onOpen={setOpenTableId} />
        </section>
      )}

      <TableSheet
        table={openTable}
        order={openOrder}
        role={session.role}
        busy={busy}
        now={now}
        onClose={() => setOpenTableId(null)}
        onAccept={(round) => openOrder && accept({ order: openOrder, round, items: [], createdAt: "", total: 0 })}
        onReject={(round) => openOrder && reject({ order: openOrder, round, items: [], createdAt: "", total: 0 })}
        onStatus={(status) =>
          openOrder &&
          act(`s${openOrder.id}`, () => api(`/api/orders/${openOrder.id}/status`, { body: { status }, app: "waiter" }), status === "ready" ? t("markedReady") : t("markedServed"))
        }
        onVoid={(itemId) => openOrder && act(`v${itemId}`, () => api(`/api/orders/${openOrder.id}/items/${itemId}/void`, { body: {}, app: "waiter" }), t("voided"))}
        onDoneCall={(c) => doneCall({ ...c, tableLabel: openTable?.label ?? "" } as OpenCall)}
        onClear={async () => {
          if (!openTable) return;
          const ok = await act(`clear${openTable.id}`, () => api(`/api/tables/${openTable.id}/clear`, { method: "POST", app: "waiter" }), t("tableCleared"));
          if (ok) setOpenTableId(null);
        }}
      />
    </div>
  );
}

function RoundCard({ r, now, busy, onAccept, onReject, onOpen }: { r: PendingRound; now: number; busy: string | null; onAccept: () => void; onReject: (reason?: string) => void; onOpen: () => void }) {
  const t = useT(waiterDict);
  const { locale } = useLocale();
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const key = `${r.order.id}:${r.round}`;
  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: -40, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: 80, transition: { duration: 0.2 } }}
      transition={spring.sheet}
      className="relative overflow-hidden rounded-tile border border-season-line bg-field-2 light:bg-surface light:shadow-card"
    >
      <span className="absolute inset-y-0 start-0 w-1 bg-season" aria-hidden />
      <button type="button" onClick={onOpen} className="flex w-full items-start justify-between gap-3 px-4 pt-3.5 text-start">
        <div>
          <p className="text-[18px] leading-tight font-bold">
            {t("tableN", { label: r.order.tableLabel ?? "—" })}
            {r.order.guestName && <span className="ms-2 text-[16px] font-semibold text-season-ink" data-guest={r.order.guestName}>· {r.order.guestName}</span>}
          </p>
          <p className="mt-0.5 text-[13px] text-ink-3">
            {t("orderN", { number: r.order.number })} · {timeAgo(t, r.createdAt, now)}
          </p>
        </div>
        <span className="rounded-full bg-season px-2.5 py-1 text-[12px] font-bold text-white">{r.round === 1 ? t("newOrder") : t("addOnRound")}</span>
      </button>
      <ul className="mx-4 mt-2.5 divide-y divide-line rounded-[12px] border border-line bg-bg/40 px-3">
        {r.items.map((i) => {
          const opts = [i.size && pick(i.size, "name", locale), ...i.options.map((o) => pick(o, "name", locale))].filter(Boolean).join(" · ");
          return (
            <li key={i.id} className="flex gap-2.5 py-2">
              <span className="tabular min-w-6 text-[15px] font-bold text-season-ink">{i.qty}×</span>
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold">{pick(i, "name", locale)}</p>
                {opts && <p className="text-[12px] text-ink-3">{opts}</p>}
                {i.note && <p className="text-[12px] text-warning">“{i.note}”</p>}
              </div>
            </li>
          );
        })}
      </ul>
      {r.order.note && <p className="mx-4 mt-2 text-[13px] text-warning">“{r.order.note}”</p>}
      <div className="flex items-center justify-between px-4 pt-2.5">
        <span className="text-[13px] text-ink-3">{t("itemsCount", { count: r.items.reduce((n, i) => n + i.qty, 0) })}</span>
        <Money fils={r.total} className="text-[15px] font-bold" />
      </div>
      <AnimatePresence mode="wait" initial={false}>
        {confirming ? (
          <motion.div key="confirm" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="flex flex-col gap-2 p-4">
            <p className="text-[14px] font-semibold">{t("rejectConfirm")}</p>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={200}
              placeholder={t("rejectReason")}
              aria-label={t("rejectReason")}
              className="h-11 rounded-[10px] border border-line bg-field px-3 text-[16px] placeholder:text-ink-3 focus:border-line-strong focus:outline-none"
            />
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setConfirming(false)} className="h-12 rounded-full border border-line text-[15px] font-semibold">
                {t("close")}
              </button>
              <button type="button" disabled={busy === `r${key}`} onClick={() => onReject(reason)} className="h-12 rounded-full bg-danger text-[15px] font-bold text-white disabled:opacity-60">
                {t("rejectYes")}
              </button>
            </div>
          </motion.div>
        ) : (
          <motion.div key="actions" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="grid grid-cols-[1fr_2fr] gap-2 p-4">
            <motion.button type="button" whileTap={{ scale: 0.95 }} onClick={() => setConfirming(true)} className="h-[52px] rounded-full border border-danger/60 text-[15px] font-semibold text-danger-ink">
              {t("reject")}
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.95 }}
              disabled={busy === `a${key}`}
              onClick={onAccept}
              className="flex h-[52px] items-center justify-center gap-2 rounded-full bg-action text-[16px] font-bold text-white disabled:opacity-60"
            >
              {busy === `a${key}` && <span className="size-4 animate-spin rounded-full border-2 border-white border-t-transparent" aria-hidden />}
              {t("accept")}
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.article>
  );
}

function Legend() {
  const t = useT(waiterDict);
  const states: TableState[] = ["free", "pending", "call", "accepted", "ready", "occupied"];
  return (
    <div className="mb-3 flex flex-wrap gap-x-3 gap-y-1.5" aria-label={t("legend")}>
      {states.map((s) => (
        <span key={s} className="flex items-center gap-1.5 text-[12px] text-ink-2">
          <span className={cn("size-2.5 rounded-full", TABLE_STATE_STYLE[s].dot)} aria-hidden />
          {t(`st_${s}`)}
        </span>
      ))}
    </div>
  );
}

function TablesGrid({ tables, onOpen, compact }: { tables: TableStatus[]; onOpen: (id: number) => void; compact?: boolean }) {
  const t = useT(waiterDict);
  const list = compact ? tables.filter((x) => tableState(x) !== "free") : tables;
  if (!list.length) return compact ? null : <p className="py-10 text-center text-ink-2">{t("noTables")}</p>;
  return (
    <div className={cn("grid grid-cols-3 gap-2.5 min-[480px]:grid-cols-4", compact && "mt-3")}>
      {list.map((tb) => {
        const st = tableState(tb);
        const style = TABLE_STATE_STYLE[st];
        const unpaid = tableUnpaid(tb);
        // A waiter call wins over a bill request for the icon; bill-only calls show a receipt.
        const billOnly = st === "call" && tb.openCalls.every((c) => c.kind === "bill");
        return (
          <motion.button
            key={tb.id}
            type="button"
            layout
            whileTap={{ scale: 0.95 }}
            transition={spring.press}
            onClick={() => onOpen(tb.id)}
            className={cn("relative flex aspect-square flex-col items-center justify-center gap-1 rounded-tile border text-center transition-colors duration-300", style.tile, st === "call" && "call-ring")}
            aria-label={`${t("tableN", { label: tb.label })} · ${t(`st_${st}`)}${unpaid ? ` · ${t("unpaid")}` : ""}`}
          >
            {unpaid && (
              <span className="absolute top-2 right-2 z-10 grid size-6 place-items-center rounded-full bg-danger text-[14px] leading-none font-black text-white ring-2 ring-bg" aria-hidden>
                !
              </span>
            )}
            {st === "pending" && <span className="absolute inset-0 animate-pulse rounded-tile bg-season/10" aria-hidden />}
            {st === "call" && (
              <>
                <span className="call-breathe absolute inset-0 rounded-tile bg-danger" aria-hidden />
                <span className="absolute top-2 left-2 z-10 grid size-8 place-items-center rounded-full bg-danger text-white shadow-[0_4px_14px_-4px_var(--color-danger)]" aria-hidden>
                  {billOnly ? <Receipt className="call-wave size-[17px]" strokeWidth={2.4} /> : <Hand className="call-wave size-[17px]" strokeWidth={2.4} />}
                </span>
              </>
            )}
            <span className="relative text-[28px] leading-none font-bold">{tb.label}</span>
            <span className={cn("relative text-[11px] font-semibold", style.text)}>{st === "call" ? (billOnly ? t("callBill") : t("callWaiter")) : t(`st_${st}`)}</span>
            {tb.order && (
              <span className="relative text-[11px] text-ink-3">
                #{tb.order.number}
              </span>
            )}
          </motion.button>
        );
      })}
    </div>
  );
}
