"use client";

import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { newRequestId } from "@/lib/request-id";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useToast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { useEventStream, type StreamEvent } from "@/lib/use-event-stream";
import { setUnsaved } from "@/components/version-watch";
import { CategoryRail, ProductGrid } from "./catalog";
import { DriveView, driveOrders, laneOf } from "./drive-view";
import { IncomingDrawer, incomingOrders } from "./incoming-drawer";
import {
  addSale,
  localDetail,
  loadPass,
  nextLocalNumber,
  offlineBlocker,
  offlineDiscounts,
  offlineLines,
  retryFailed,
  savePass,
  storageWorks,
  ticketApproval,
  timeoutSignal,
  type OfflinePass,
  type OfflineSale,
  type OfflineSell,
} from "./lib/offline";
import { useOfflineQueue } from "./offline-sync";
import { businessDateClient } from "./lib/format";
import { usePosText } from "./lib/i18n";
import { chime, haptic, unlockAudio } from "./lib/sound";
import {
  checkoutBody,
  emptyTicket,
  hasDiscountRules,
  lineFromProduct,
  defaultConfig,
  lineTotal,
  needsSheet,
  newLines,
  orderToTicket,
  ticketReducer,
  ticketTotals,
  type NewLineInput,
  type Ticket,
  type TicketLine,
} from "./lib/ticket";
import { publishDisplay } from "./lib/customer-display";
import type {
  DiscountRule,
  HeldTicketRow,
  MenuCategory,
  MenuProduct,
  PosBranch,
  PosOrderDetail,
  PosSession,
  ReceiptSettings,
  TableStatusWire,
  WireOrder,
  WireShift,
} from "./lib/types";
import { OrdersView } from "./orders-view";
import { useConfirm } from "./overlay";
import { PaymentModal } from "./payment-modal";
import { ProductSheet } from "./product-sheet";
import { DayReportDoc, ReceiptDoc, ShiftReportDoc, usePrinter } from "./receipt";
import { ReportsView } from "./reports-view";
import { ManagerPinModal, type Approval } from "./shake-pin";
import { ShiftCloseModal } from "./shift-close";
import { ShiftOpen } from "./shift-open";
import { TicketPanel } from "./ticket-panel";
import { DiscountModal, HeldListModal, HoldModal, TablePickerModal } from "./ticket-modals";
import { useMyRequests } from "@/components/hr/my-requests";
import { barDict } from "@/i18n/dictionaries/bar";
import { useT } from "@/i18n/client";
import { useBranch } from "@/lib/use-branch";
import { TopBar, type PosView } from "./top-bar";

export type PosAppProps = {
  session: PosSession;
  branch: PosBranch;
  categories: MenuCategory[];
  settings: ReceiptSettings;
  initialShift: WireShift | null;
};

type DiscountTarget = { kind: "line"; key: string } | { kind: "order" };
const AUTO_PRINT_KEY = "cafeflow.pos.autoPrint";

const readAutoPrint = () => {
  try {
    return localStorage.getItem(AUTO_PRINT_KEY) !== "0";
  } catch {
    return true;
  }
};

export function PosApp({ session, branch, categories, settings, initialShift }: PosAppProps) {
  const { t, name, err, locale } = usePosText();
  const tb = useT(barDict);
  useBranch("pos", branch.id);
  const toast = useToast();
  const router = useRouter();
  const confirmer = useConfirm();
  const printer = usePrinter();

  const [shift, setShift] = useState<WireShift | null>(initialShift);
  const [view, setView] = useState<PosView>(initialShift?.kind === "drive" ? "drive" : "sell");
  /** This cashier works the drive-thru window: their own drawer, the lane first, no table orders. */
  const atWindow = shift?.kind === "drive";
  /** The counter and the window are kept apart (each has its own drawer): drive-thru cars are the window's only. */
  const driveMine = atWindow;
  const roleRef = useRef({ atWindow, driveMine });
  roleRef.current = { atWindow, driveMine };
  const [ticket, dispatch] = useReducer(ticketReducer, undefined, emptyTicket);
  const ticketRef = useRef(ticket);
  ticketRef.current = ticket;
  const totals = useMemo(() => ticketTotals(ticket, settings.taxRate), [ticket, settings.taxRate]);

  // The customer screen (/pos/display, a second window) mirrors the ticket; after a payment it
  // keeps showing "thank you" for a while even though the till already moved on.
  const displayPaidAt = useRef(0);
  useEffect(() => {
    const loc = locale === "en" ? "en" : "ar";
    if (ticket.lines.length === 0) {
      if (Date.now() - displayPaidAt.current > 12_000) publishDisplay({ kind: "idle", locale: loc, at: Date.now() });
      return;
    }
    if (ticket.orderId && totals.amountDue <= 0 && ticket.lines.every((l) => l.paid)) return;
    displayPaidAt.current = 0;
    publishDisplay({
      kind: "order",
      locale: loc,
      at: Date.now(),
      lines: ticket.lines.map((l) => ({ key: l.key, nameAr: l.nameAr, nameEn: l.nameEn, metaAr: l.metaAr, metaEn: l.metaEn, qty: l.qty, total: lineTotal(l) })),
      subtotal: totals.subtotal,
      discount: totals.total,
      tax: totals.tax,
      taxRate: settings.taxRate,
      total: totals.grand,
      paid: totals.netPaid,
      due: totals.amountDue,
    });
  }, [ticket, totals, locale, settings.taxRate]);

  const [activeCat, setActiveCat] = useState<number | null>(categories[0]?.id ?? null);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [sheet, setSheet] = useState<{ product: MenuProduct; editing: TicketLine | null } | null>(null);

  const [openOrders, setOpenOrders] = useState<WireOrder[]>([]);
  const [drawer, setDrawer] = useState(false);
  const [drawerBusy, setDrawerBusy] = useState<string | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const [held, setHeld] = useState<HeldTicketRow[]>([]);
  const [heldOpen, setHeldOpen] = useState(false);
  const [heldLoading, setHeldLoading] = useState(false);
  const [holdOpen, setHoldOpen] = useState(false);

  const [tables, setTables] = useState<TableStatusWire[]>([]);
  const [tablesOpen, setTablesOpen] = useState(false);
  const tablesOpenRef = useRef(false);
  tablesOpenRef.current = tablesOpen;
  const [tablesLoading, setTablesLoading] = useState(false);

  const [discountTarget, setDiscountTarget] = useState<DiscountTarget | null>(null);
  const [pendingRule, setPendingRule] = useState<{ target: DiscountTarget; rule: DiscountRule } | null>(null);
  const [managerPin, setManagerPin] = useState(false);
  const [voidPin, setVoidPin] = useState<TicketLine | null>(null);
  const [shiftClose, setShiftClose] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [autoPrint, setAutoPrint] = useState(true);

  useEffect(() => setAutoPrint(readAutoPrint()), []);

  const isManager = session.role === "manager" || session.role === "owner";
  // Inventory: managers see a badge on sold lines whose ingredients went below zero.
  const [shortIds, setShortIds] = useState<number[]>([]);
  useEffect(() => {
    if (!isManager) return;
    api<{ productId: number }[]>("/api/inventory/short", { app: "pos" })
      .then((rows) => setShortIds(rows.map((r) => r.productId)))
      .catch(() => undefined);
  }, [isManager, refreshKey]);
  const productsById = useMemo(() => new Map(categories.flatMap((c) => c.products.map((p) => [p.id, p] as const))), [categories]);

  // ------------------------------------------------------------------ data

  const loadOpenOrders = useCallback(async (): Promise<WireOrder[]> => {
    try {
      const list = await api<WireOrder[]>("/api/orders?status=open&limit=200", { app: "pos" });
      setOpenOrders(list);
      return list;
    } catch {
      return []; // the stream reconnect refetches
    }
  }, []);

  const loadHeld = useCallback(async () => {
    setHeldLoading(true);
    try {
      setHeld(await api<HeldTicketRow[]>("/api/pos/held", { app: "pos" }));
    } catch {
      /* ignore */
    } finally {
      setHeldLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!shift) return;
    void loadOpenOrders();
    void loadHeld();
    // Safety net next to SSE: a light poll and a refetch when the tab comes back.
    const id = setInterval(() => void loadOpenOrders(), 20_000);
    const onVisible = () => document.visibilityState === "visible" && void loadOpenOrders();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [shift, loadOpenOrders, loadHeld]);

  const lane = useMemo(() => driveOrders(openOrders), [openOrders]);
  const incoming = useMemo(() => incomingOrders(openOrders, ticket.orderId), [openOrders, ticket.orderId]);

  /** Reload the loaded order from the server, keeping the cashier's unsent lines. */
  const reloadTicketOrder = useCallback(async (orderId: string) => {
    const detail = await api<PosOrderDetail>(`/api/pos/orders/${orderId}`, { app: "pos" });
    const current = ticketRef.current;
    if (current.orderId !== orderId) return detail;
    const next = orderToTicket(detail);
    const fresh = newLines(current);
    // Discounts the cashier changed and hasn't sent stay as they are.
    const mine = new Map(current.lines.filter((l) => l.itemId).map((l) => [l.itemId, l.discount]));
    const lines = current.discountsDirty ? next.lines.map((l) => ({ ...l, discount: mine.has(l.itemId) ? mine.get(l.itemId) : l.discount })) : next.lines;
    const orderDiscount = current.discountsDirty ? current.orderDiscount : next.orderDiscount;
    dispatch({ type: "load", ticket: { ...next, orderDiscount, lines: [...lines, ...fresh], approval: current.approval, approvedBy: current.approvedBy, discountsDirty: current.discountsDirty } });
    return detail;
  }, []);

  const requests = useMyRequests("pos");
  const onRequestEvent = requests.onEvent;
  const refetchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onStream = useCallback(
    (e: StreamEvent) => {
      if (e.type === "menu.updated") return router.refresh();
      if (e.type === "drive.updated" || e.type === "shift.opened" || e.type === "shift.closed") return router.refresh();
      if (e.type === "hr.request") return onRequestEvent();
      if (e.type === "call.created" && e.kind === "bill") {
        chime();
        void api<TableStatusWire[]>("/api/tables", { app: "pos" })
          .then((list) => toast.info(t("billCalled", { label: list.find((x) => x.id === e.tableId)?.label ?? "" })))
          .catch(() => undefined);
        return;
      }
      // The table list stays true while the cashier is looking at it: a table taken or cleared shows at once.
      if (tablesOpenRef.current && (e.type.startsWith("order.") || e.type.startsWith("table."))) {
        void api<TableStatusWire[]>("/api/tables", { app: "pos" }).then(setTables).catch(() => undefined);
      }
      if (!e.type.startsWith("order.")) return;
      // The barista finished an order that has no table to go to: hand it over.
      const isDrive = typeof e.driveNumber === "number";
      const mine = isDrive ? roleRef.current.driveMine : !roleRef.current.atWindow;
      if (mine && e.type === "order.updated" && e.reason === "prepared" && e.allMade === true && e.tableId === null) {
        chime();
        toast.success(typeof e.driveNumber === "number" ? t("driveReadyToast", { n: e.driveNumber }) : tb("cashierReady", { n: String(e.number ?? "") }));
      }
      clearTimeout(refetchTimer.current);
      refetchTimer.current = setTimeout(() => {
        void loadOpenOrders();
        setRefreshKey((k) => k + 1);
      }, 120);
      const isNewQr = e.source === "qr" && (e.type === "order.created" || (e.type === "order.updated" && e.reason === "round_added"));
      if (isNewQr && mine) {
        chime();
        haptic([20, 60, 20]);
        if (typeof e.driveNumber === "number") {
          toast.info(t(e.type === "order.created" ? "driveNewToast" : "driveMoreToast", { n: e.driveNumber }));
          return void loadOpenOrders();
        }
        void loadOpenOrders().then((list) => {
          const o = list.find((x) => x.id === e.orderId);
          toast.info(t("newQrOrder", { table: o?.tableLabel ? t("tableN", { label: o.tableLabel }) : `#${String(e.number ?? "")}` }));
        });
      }
      const current = ticketRef.current;
      if (current.orderId && e.orderId === current.orderId && !payOpen) void reloadTicketOrder(current.orderId).catch(() => undefined);
    },
    [router, loadOpenOrders, toast, t, payOpen, reloadTicketOrder, onRequestEvent, tb],
  );
  const stream = useEventStream(shift ? "/api/stream?app=pos" : null, {
    onEvent: onStream,
    onReconnect: () => {
      void loadOpenOrders();
      setRefreshKey((k) => k + 1);
    },
  });

  // ------------------------------------------------------------------ offline till

  const offlineQueue = useOfflineQueue();
  const offlineWaiting = offlineQueue.filter((s) => s.state === "waiting");
  const offlineFailed = offlineQueue.length - offlineWaiting.length;
  /** Signed pass that lets this till keep sales with no connection during this shift (counter only). */
  const [pass, setPass] = useState<OfflinePass | null>(null);
  const shiftId = shift?.kind === "counter" ? shift.id : null;
  useEffect(() => {
    if (shiftId === null) return setPass(null);
    setPass(loadPass(branch.id, session.staffId, shiftId));
    let alive = true;
    const refresh = () =>
      api<{ pass: OfflinePass | null }>("/api/pos/offline/pass", { app: "pos" })
        .then(({ pass: fresh }) => {
          if (!alive) return;
          savePass(branch.id, session.staffId, fresh);
          setPass(fresh && fresh.shiftId === shiftId ? fresh : null);
        })
        .catch(() => undefined); // offline: keep the stored one
    void refresh();
    const timer = setInterval(refresh, 6 * 3600_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [shiftId, branch.id, session.staffId]);

  const [netDown, setNetDown] = useState(false);
  useEffect(() => {
    const check = () => setNetDown(!navigator.onLine);
    check();
    window.addEventListener("online", check);
    window.addEventListener("offline", check);
    return () => {
      window.removeEventListener("online", check);
      window.removeEventListener("offline", check);
    };
  }, []);
  /** No connection right now, most likely: a sale goes straight to the device instead of waiting for the server. */
  const likelyOffline = netDown || stream === "reconnecting";

  /** Why the ticket on screen can't be sold offline (null when it can). */
  const offlineWhy = offlineBlocker(ticket) ?? (pass ? null : "noPass");

  /**
   * Keeps a paid sale on this till (no connection) and gives back the stand-in order for the receipt.
   * `committed`: the order this payment had just made on the server before the connection went; the
   * upload pays that one instead of making a second.
   */
  const sellOffline: OfflineSell = useCallback(
    (payment, committed) => {
      const current = ticketRef.current;
      const fresh = committed && committed.paidTotal === 0 && committed.type === "takeaway" && committed.tableId === null;
      const why = fresh ? null : (offlineBlocker(current) ?? (pass ? null : "noPass"));
      if (why || !pass) return { why: why ?? "noPass" };
      if (!storageWorks()) return { why: "noStorage" };
      // The online try used this id: if it did reach the server, that order is paid instead of a second one.
      const body = checkoutBody(current);
      const tried = requestId.current && body && requestId.current.body === JSON.stringify(body) ? requestId.current.id : null;
      const now = new Date();
      const total = fresh ? committed.total : ticketTotals(current, settings.taxRate).grand;
      const sale: OfflineSale = {
        clientId: fresh ? committed.id : (tried ?? newRequestId()),
        localNumber: nextLocalNumber(now),
        soldAt: now.toISOString(),
        note: null,
        lines: offlineLines(current, productsById),
        ...(fresh ? {} : { discounts: offlineDiscounts(current), approval: hasDiscountRules(current) ? ticketApproval(current.approval) : null }),
        payment,
        pass: pass.token,
        branchId: branch.id,
        staffId: session.staffId,
        staffName: session.name,
        total,
        state: "waiting",
        tries: 0,
      };
      if (!addSale(sale)) return { why: "noStorage" };
      requestId.current = null;
      return { detail: localDetail(sale, branch.id, settings.taxRate) };
    },
    [pass, productsById, branch.id, session.staffId, session.name, settings.taxRate],
  );

  // Tell the cashier when the sales kept on the device have gone up.
  const lastWaiting = useRef(offlineWaiting.length);
  useEffect(() => {
    const before = lastWaiting.current;
    lastWaiting.current = offlineWaiting.length;
    if (before > 0 && offlineWaiting.length === 0) {
      toast.success(t("offlineUploaded", { n: before }));
      void loadOpenOrders();
    }
  }, [offlineWaiting.length, toast, t, loadOpenOrders]);

  const retryOffline = () => void retryFailed();

  // ------------------------------------------------------------------ catalog

  const visibleProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q) {
      const all = categories.flatMap((c) => c.products);
      return all.filter((p) => p.nameAr.toLowerCase().includes(q) || p.nameEn.toLowerCase().includes(q) || String(p.id) === q).slice(0, 60);
    }
    return categories.find((c) => c.id === activeCat)?.products ?? [];
  }, [categories, activeCat, query]);

  const addLine = useCallback((line: NewLineInput) => {
    haptic(8);
    dispatch({ type: "add", line });
  }, []);

  const tapProduct = useCallback(
    (p: MenuProduct) => {
      if (needsSheet(p)) return setSheet({ product: p, editing: null });
      const cfg = defaultConfig(p);
      addLine(lineFromProduct(p, cfg.sizeId, cfg.optionIds, 1, ""));
    },
    [addLine],
  );

  // The drive-thru window rings up drive-thru orders only; the counter never does.
  useEffect(() => {
    if (ticket.orderId || ticket.lines.length > 0) return;
    if (atWindow && ticket.type !== "drive_thru") dispatch({ type: "setType", orderType: "drive_thru" });
    if (!atWindow && ticket.type === "drive_thru") dispatch({ type: "setType", orderType: "takeaway" });
  }, [atWindow, ticket.orderId, ticket.lines.length, ticket.type]);
  const showDrive = atWindow;
  useEffect(() => {
    if (view === "drive" && !showDrive) setView("sell");
  }, [view, showDrive]);

  // Typing anywhere on the sell screen goes to the search box (barcode scanners type + Enter).
  useEffect(() => {
    if (view !== "sell" || !shift) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (document.querySelector("[data-pos-overlay]")) return;
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, shift]);

  // ------------------------------------------------------------------ commit / pay

  /** One commit at a time, and the same request id until it succeeds: a slow network can't make two orders. */
  const inFlight = useRef<Promise<PosOrderDetail> | null>(null);
  const requestId = useRef<{ body: string; id: string } | null>(null);
  const commitOnce = useCallback(async (): Promise<PosOrderDetail> => {
    const current = ticketRef.current;
    const body = checkoutBody(current);
    if (!body) return api<PosOrderDetail>(`/api/pos/orders/${current.orderId}`, { app: "pos" });
    try {
      const same = JSON.stringify(body);
      if (requestId.current?.body !== same) requestId.current = { body: same, id: newRequestId() };
      // A dead connection must not hold the guest for minutes: give up and offer the offline sale.
      const detail = await api<PosOrderDetail>("/api/pos/checkout", { body: { ...body, requestId: requestId.current.id }, app: "pos", signal: timeoutSignal(15_000) });
      requestId.current = null;
      dispatch({ type: "load", ticket: orderToTicket(detail) });
      return detail;
    } catch (e) {
      if (e instanceof ApiError && (e.code === "approval_invalid" || e.code === "approval_required")) {
        dispatch({ type: "approval", token: "", name: "" });
        setManagerPin(true);
      }
      if (e instanceof ApiError && e.code === "price_changed") router.refresh();
      if (e instanceof ApiError && e.code === "table_has_order" && typeof e.details?.orderId === "string") {
        // The table got an order meanwhile (QR): put these items on it instead.
        const other = await api<PosOrderDetail>(`/api/pos/orders/${e.details.orderId}`, { app: "pos" });
        const next = orderToTicket(other);
        const keep = newLines(ticketRef.current);
        dispatch({ type: "load", ticket: { ...next, lines: [...next.lines, ...keep], discountsDirty: keep.some((l) => !!l.discount) } });
      }
      throw e;
    }
  }, [router]);
  const commit = useCallback((): Promise<PosOrderDetail> => {
    inFlight.current ??= commitOnce().finally(() => {
      inFlight.current = null;
    });
    return inFlight.current;
  }, [commitOnce]);

  // The menu changed: unsent lines take the new prices (checkout refuses the old ones).
  useEffect(() => {
    dispatch({ type: "reprice", products: productsById });
  }, [productsById]);

  const printReceipt = useCallback(
    (detail: PosOrderDetail) => printer.print(<ReceiptDoc order={detail} settings={settings} branch={branch} cashier={session.name} />),
    [printer, settings, branch, session.name],
  );

  const onPaid = useCallback(
    (detail: PosOrderDetail) => {
      dispatch({ type: "load", ticket: orderToTicket(detail) });
      const fully = detail.total - (detail.paidTotal - detail.refundedTotal) <= 0;
      if (fully) {
        displayPaidAt.current = Date.now();
        publishDisplay({ kind: "paid", locale: locale === "en" ? "en" : "ar", at: Date.now(), total: detail.total, change: detail.payments.at(-1)?.change ?? 0 });
      }
      if (fully && autoPrint) setTimeout(() => printReceipt(detail), 900);
    },
    [autoPrint, printReceipt, locale],
  );

  /** Opened from the drive-thru lane: back to it when the payment is done. */
  const fromLane = useRef(false);
  const onPayDone = useCallback(() => {
    setPayOpen(false);
    if (fromLane.current) setView("drive");
    fromLane.current = false;
    dispatch({ type: "clear" });
    void loadOpenOrders();
  }, [loadOpenOrders]);

  /** Nothing to collect (fully discounted, or already covered): finish the order without a payment. */
  const finishFree = async () => {
    setBusy(true);
    try {
      const detail = await commit();
      // A drive-thru order stays on the lane until it is handed over.
      if (detail.type !== "drive_thru") await api(`/api/orders/${detail.id}/status`, { body: { status: "closed" }, app: "pos" });
      toast.success(t("orderFinished"));
      if (autoPrint) printReceipt(detail);
      dispatch({ type: "clear" });
      void loadOpenOrders();
    } catch (e) {
      toast.error(err(e));
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    setBusy(true);
    try {
      const detail = await commit();
      toast.success(t("sent", { order: t("orderN", { number: detail.number }) }));
      dispatch({ type: "clear" });
      void loadOpenOrders();
    } catch (e) {
      toast.error(err(e));
    } finally {
      setBusy(false);
    }
  };

  // ------------------------------------------------------------------ hold / recall

  const autoLabel = (tk: Ticket) => tk.label || (tk.tableLabel ? t("tableN", { label: tk.tableLabel }) : `${tk.deliveryApp ? t(tk.deliveryApp) : t(tk.type === "drive_thru" ? "drive" : "takeaway")} · ${t("itemsN", { count: tk.lines.reduce((s, l) => s + l.qty, 0) })}`);

  const holdCurrent = async (label: string) => {
    const tk = ticketRef.current;
    const tot = ticketTotals(tk, settings.taxRate);
    await api("/api/pos/held", {
      body: { label: label || autoLabel(tk), payload: { ...tk, approval: null, label: label || tk.label }, total: tot.grand, itemsCount: tot.count },
      app: "pos",
    });
    dispatch({ type: "clear" });
    void loadHeld();
  };

  const doHold = async (label: string) => {
    setBusy(true);
    try {
      await holdCurrent(label);
      setHoldOpen(false);
      toast.success(t("holdSaved"));
    } catch (e) {
      toast.error(err(e));
    } finally {
      setBusy(false);
    }
  };

  /** Before replacing the ticket: park unsent lines so nothing is lost. */
  const parkIfNeeded = async () => {
    if (newLines(ticketRef.current).length > 0) await holdCurrent("");
  };

  const recall = async (row: HeldTicketRow) => {
    try {
      await parkIfNeeded();
      const res = await api<{ payload: Ticket }>(`/api/pos/held/${row.id}/recall`, { app: "pos", method: "POST" });
      const restored: Ticket = { ...emptyTicket(), ...res.payload, approval: null, approvedBy: null, label: res.payload.label ?? row.label };
      dispatch({ type: "load", ticket: restored });
      if (restored.orderId) {
        const linked = await reloadTicketOrder(restored.orderId).catch(() => null);
        // The order was finished meanwhile: what wasn't sent yet becomes a new order.
        if (linked && (linked.status === "closed" || linked.status === "cancelled")) {
          const keep = newLines(ticketRef.current).map((l) => ({ ...l, discount: null }));
          dispatch({ type: "load", ticket: { ...emptyTicket(), lines: keep, label: restored.label } });
        }
      }
      setHeldOpen(false);
      toast.success(t("recalled"));
      void loadHeld();
    } catch (e) {
      toast.error(err(e));
    }
  };

  const discard = async (row: HeldTicketRow) => {
    if (!(await confirmer.ask({ title: `${t("discard")} · ${row.label}`, confirmLabel: t("discard"), danger: true }))) return;
    try {
      await api(`/api/pos/held/${row.id}`, { method: "DELETE", app: "pos" });
      void loadHeld();
    } catch (e) {
      toast.error(err(e));
    }
  };

  // ------------------------------------------------------------------ orders into the ticket

  const loadOrder = async (orderId: string, opts: { keepNew?: boolean; pay?: boolean } = {}) => {
    try {
      const keep = opts.keepNew ? newLines(ticketRef.current) : [];
      if (!opts.keepNew) await parkIfNeeded();
      const detail = await api<PosOrderDetail>(`/api/pos/orders/${orderId}`, { app: "pos" });
      const next = orderToTicket(detail);
      dispatch({ type: "load", ticket: { ...next, lines: [...next.lines, ...keep], discountsDirty: keep.some((l) => !!l.discount) } });
      setDrawer(false);
      setView("sell");
      fromLane.current = !!opts.pay;
      if (opts.pay) setPayOpen(true);
      else toast.success(t("loaded", { order: detail.driveNumber !== null ? t("driveN", { n: detail.driveNumber }) : t("orderN", { number: detail.number }) }));
    } catch (e) {
      toast.error(err(e));
    }
  };

  const fromDrawer = async (o: WireOrder) => {
    setDrawerBusy(o.id);
    await loadOrder(o.id);
    setDrawerBusy(null);
  };

  const acceptRound = async (o: WireOrder, round: number) => {
    setDrawerBusy(o.id);
    try {
      await api(`/api/orders/${o.id}/rounds/${round}/accept`, { method: "POST", app: "pos" });
      toast.success(t("accepted"));
      await loadOpenOrders();
    } catch (e) {
      toast.error(err(e));
    } finally {
      setDrawerBusy(null);
    }
  };

  // Whether this branch has tables at all (a dine-in order then has to pick one).
  useEffect(() => {
    if (!shift) return;
    void api<TableStatusWire[]>("/api/tables", { app: "pos" }).then(setTables).catch(() => undefined);
  }, [shift, refreshKey]);

  // A new version waits while the ticket holds lines not sent yet.
  useEffect(() => {
    setUnsaved(newLines(ticket).length > 0);
    return () => setUnsaved(false);
  }, [ticket]);

  const openTables = async () => {
    setTablesOpen(true);
    setTablesLoading(true);
    try {
      setTables(await api<TableStatusWire[]>("/api/tables", { app: "pos" }));
    } catch (e) {
      toast.error(err(e));
    } finally {
      setTablesLoading(false);
    }
  };

  const pickTable = async (tb: TableStatusWire | null) => {
    setTablesOpen(false);
    if (tb?.order) return loadOrder(tb.order.id, { keepNew: true });
    dispatch({ type: "setTable", tableId: tb?.id ?? null, tableLabel: tb?.label ?? null });
  };

  const voidLine = async (line: TicketLine) => {
    if (!ticketRef.current.orderId || !line.itemId) return;
    if (!(await confirmer.ask({ title: t("voidConfirm", { name: name(line) }), confirmLabel: t("void"), danger: true }))) return;
    await doVoid(line);
  };
  // An item already accepted needs a manager: the server asks, the manager types their PIN, we try again.
  const doVoid = async (line: TicketLine, approval?: Approval) => {
    const orderId = ticketRef.current.orderId;
    if (!orderId || !line.itemId) return;
    try {
      await api(`/api/orders/${orderId}/items/${line.itemId}/void`, { body: { reason: "pos_void", approval: approval?.token ?? null }, app: "pos" });
      await reloadTicketOrder(orderId);
      toast.success(approval ? `${t("voided")} · ${t("approvedBy", { name: approval.managerName })}` : t("voided"));
    } catch (e) {
      if (!approval && e instanceof ApiError && e.code === "approval_required") return setVoidPin(line);
      toast.error(err(e));
    }
  };

  const clearTicket = async () => {
    if (newLines(ticketRef.current).length > 0 && !(await confirmer.ask({ title: t("clearConfirm"), confirmLabel: t("clear"), danger: true }))) return;
    dispatch({ type: "clear" });
  };

  // ------------------------------------------------------------------ discounts

  const applyRule = (target: DiscountTarget, rule: DiscountRule | null) => {
    if (target.kind === "line") dispatch({ type: "lineDiscount", key: target.key, discount: rule });
    else dispatch({ type: "orderDiscount", discount: rule });
  };

  const onDiscount = (rule: DiscountRule | null) => {
    const target = discountTarget;
    if (!target) return;
    setDiscountTarget(null);
    // One manager PIN is for one discount: changing it asks again.
    if (!rule || isManager) {
      applyRule(target, rule);
      if (rule) toast.success(t("discountApplied"));
      return;
    }
    setPendingRule({ target, rule });
    setManagerPin(true);
  };

  const onApproved = (a: Approval) => {
    setManagerPin(false);
    // A PIN typed offline travels sealed with the sale and is checked on upload.
    dispatch({ type: "approval", token: a.offlinePin ? `offline:${a.offlinePin}` : a.token, name: a.managerName });
    if (pendingRule) {
      applyRule(pendingRule.target, pendingRule.rule);
      toast.success(a.offlinePin ? `${t("discountApplied")} · ${t("offlineApprovalLater")}` : `${t("discountApplied")} · ${t("approvedBy", { name: a.managerName })}`);
      setPendingRule(null);
    }
  };

  const discountLine = discountTarget?.kind === "line" ? ticket.lines.find((l) => l.key === discountTarget.key) : null;
  const discountBase = discountLine ? lineTotal(discountLine) : totals.subtotal - totals.lineTotal;

  // ------------------------------------------------------------------ session

  const logout = async () => {
    if (newLines(ticketRef.current).length > 0) await holdCurrent("").catch(() => undefined);
    await api("/api/auth/logout", { body: { app: "pos" } }).catch(() => undefined);
    router.refresh();
  };

  const toggleAutoPrint = () => {
    setAutoPrint((v) => {
      try {
        localStorage.setItem(AUTO_PRINT_KEY, v ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !v;
    });
  };

  // ------------------------------------------------------------------ render

  const title = query ? t("resultsFor", { q: query }) : name(categories.find((c) => c.id === activeCat) ?? { nameAr: "", nameEn: "" });

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-bg text-ink" onPointerDown={unlockAudio}>
      <TopBar
        session={session}
        branch={branch}
        shift={shift}
        view={view}
        onView={setView}
        incomingCount={atWindow ? null : incoming.length}
        atWindow={atWindow}
        driveCount={showDrive ? lane.filter((o) => laneOf(o) === "new").length : null}
        onOpenIncoming={() => setDrawer(true)}
        stream={stream}
        offline={{ waiting: offlineWaiting.length, failed: offlineFailed }}
        onOffline={retryOffline}
        autoPrint={autoPrint}
        onToggleAutoPrint={toggleAutoPrint}
        onCloseShift={() => setShiftClose(true)}
        onRequests={requests.open}
        unseenRequests={requests.unseen}
        onLogout={logout}
      />
      {requests.sheet}

      {!shift ? (
        <ShiftOpen
          name={session.name}
          drive={branch.drive ? { till: branch.drive.till && branch.drive.till.staffId !== session.staffId ? branch.drive.till.name : null } : null}
          onOpened={(s) => {
            setShift(s);
            setView(s.kind === "drive" ? "drive" : "sell");
            router.refresh();
          }}
          onLogout={logout}
        />
      ) : (
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={view} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="flex min-h-0 flex-1">
            {view === "sell" && (
              <>
                <CategoryRail
                  categories={categories}
                  active={query ? null : activeCat}
                  onPick={(id) => {
                    setQuery("");
                    setActiveCat(id);
                  }}
                />
                <ProductGrid
                  products={visibleProducts}
                  query={query}
                  onQuery={setQuery}
                  onTap={tapProduct}
                  onSubmitSearch={() => {
                    if (visibleProducts.length === 1) {
                      tapProduct(visibleProducts[0]);
                      setQuery("");
                    }
                  }}
                  title={title}
                  searchRef={searchRef}
                />
                <TicketPanel
                  ticket={ticket}
                  totals={totals}
                  taxRate={settings.taxRate}
                  drive={atWindow}
                  dispatch={dispatch}
                  heldCount={held.length}
                  busy={busy}
                  onPay={() => setPayOpen(true)}
                  onSend={send}
                  onHold={() => setHoldOpen(true)}
                  onShowHeld={() => {
                    setHeldOpen(true);
                    void loadHeld();
                  }}
                  onPickTable={openTables}
                  hasTables={tables.length > 0}
                  deliveryApps={settings.deliveryApps}
                  onClear={clearTicket}
                  onEditLine={(line) => {
                    const p = line.productId ? productsById.get(line.productId) : undefined;
                    if (p) setSheet({ product: p, editing: line });
                  }}
                  onVoidLine={voidLine}
                  onDiscountLine={(line) => setDiscountTarget({ kind: "line", key: line.key })}
                  onDiscountOrder={() => setDiscountTarget({ kind: "order" })}
                  onFinishFree={finishFree}
                  shortProductIds={shortIds}
                />
              </>
            )}
            {view === "drive" && <DriveView orders={lane} open={branch.drive?.open ?? false} token={branch.drive?.token ?? null} onOpenTicket={(id) => loadOrder(id)} onPay={(id) => loadOrder(id, { pay: true })} onChanged={loadOpenOrders} />}
            {view === "orders" && <OrdersView session={session} refreshKey={refreshKey} taxRate={settings.taxRate} driveOnly={atWindow} onLoadOrder={(id) => loadOrder(id)} onPrint={printReceipt} />}
            {view === "reports" && (
              <ReportsView
                refreshKey={refreshKey}
                onCloseShift={() => setShiftClose(true)}
                onPrintDay={(data) => printer.print(<DayReportDoc report={data.report} settings={settings} branch={branch} cashier={session.name} />)}
                onPrintX={(data) => data.shift && printer.print(<ShiftReportDoc kind="X" summary={data.shift} report={data.report.from === businessDateClient() ? data.report : null} settings={settings} branch={branch} cashier={session.name} />)}
              />
            )}
          </motion.div>
        </AnimatePresence>
      )}

      <ProductSheet
        product={sheet?.product ?? null}
        editing={sheet?.editing}
        onClose={() => setSheet(null)}
        onSubmit={(line) => {
          if (sheet?.editing) dispatch({ type: "replaceLine", key: sheet.editing.key, line });
          else addLine(line);
          setSheet(null);
        }}
      />
      <IncomingDrawer open={drawer} onClose={() => setDrawer(false)} orders={incoming} busyId={drawerBusy} onLoad={fromDrawer} onAccept={acceptRound} />
      <PaymentModal
        open={payOpen}
        onClose={() => {
          const tk = ticketRef.current;
          // Closing the "paid" screen also ends the sale.
          if (tk.orderId && tk.lines.length > 0 && tk.lines.every((l) => l.paid)) onPayDone();
          else {
            setPayOpen(false);
            // Not paid after all: back to the lane, with nothing left on the ticket.
            if (fromLane.current && newLines(tk).length === 0 && !tk.discountsDirty) {
              fromLane.current = false;
              dispatch({ type: "clear" });
              setView("drive");
            }
          }
        }}
        previewDue={totals.amountDue}
        deliveryApp={ticket.type === "delivery" ? (ticket.deliveryApp ?? null) : null}
        ensureCommitted={commit}
        offline={{ likely: likelyOffline, why: offlineWhy, sell: sellOffline }}
        onPaid={onPaid}
        onDone={onPayDone}
        onPrint={printReceipt}
      />
      <DiscountModal
        open={!!discountTarget}
        title={discountLine ? t("discountFor", { name: name(discountLine) }) : t("discountOrder")}
        base={discountBase}
        current={discountLine ? (discountLine.discount ?? null) : ticket.orderDiscount}
        onClose={() => setDiscountTarget(null)}
        onApply={onDiscount}
      />
      <ManagerPinModal
        open={managerPin}
        action="discount"
        onClose={() => {
          setManagerPin(false);
          setPendingRule(null);
        }}
        onApproved={onApproved}
      />
      <ManagerPinModal
        open={!!voidPin}
        action="void"
        onClose={() => setVoidPin(null)}
        onApproved={(a) => {
          const line = voidPin;
          setVoidPin(null);
          if (line) void doVoid(line, a);
        }}
      />
      <HoldModal open={holdOpen} onClose={() => setHoldOpen(false)} onHold={doHold} busy={busy} />
      <HeldListModal open={heldOpen} onClose={() => setHeldOpen(false)} rows={held} loading={heldLoading} onRecall={recall} onDiscard={discard} />
      <TablePickerModal open={tablesOpen} onClose={() => setTablesOpen(false)} tables={tables} loading={tablesLoading} selectedId={ticket.tableId} onPick={pickTable} />
      <ShiftCloseModal
        open={shiftClose}
        offlineWaiting={offlineWaiting.filter((s) => s.staffId === session.staffId)}
        onClose={() => setShiftClose(false)}
        onPrintZ={(summary) => printer.print(<ShiftReportDoc kind="Z" summary={summary} settings={settings} branch={branch} cashier={session.name} />)}
        onFinished={() => {
          setShiftClose(false);
          setShift(null);
          void logout();
        }}
      />
      {confirmer.node}
      {printer.portal}
    </div>
  );
}
