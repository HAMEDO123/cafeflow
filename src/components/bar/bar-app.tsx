"use client";

import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CarFront, Check, Coffee, LogOut, SlidersHorizontal, Thermometer, Undo2, type LucideIcon } from "@/components/ui/icons";
import { needsReading, TempLogger, type TempFridge } from "@/components/inventory/temp-logger";
import { MyRequestsButton, useMyRequests } from "@/components/hr/my-requests";
import { Button, Dialog, LocaleToggle, ThemeToggle, useToast } from "@/components/ui";
import { chimeReady, playChime, unlockChime } from "@/components/waiter/chime";
import { barDict } from "@/i18n/dictionaries/bar";
import { errorMessage, errorsDict } from "@/i18n/dictionaries/errors";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useBranch } from "@/lib/use-branch";
import { useEventStream } from "@/lib/use-event-stream";
import type { BarBoard, BarItem, BarOrder } from "@/server/bar";

type Props = { session: { name: string }; branch: { id: number; nameAr: string; nameEn: string }; categories: { id: number; nameAr: string; nameEn: string }[]; initial: BarBoard };

/** Minutes an order may wait before its card turns amber, then red. */
const SLOW = 5;
const LATE = 9;
const FILTER_KEY = "cafeflow.bar.categories";

const minutes = (iso: string, now: number) => Math.max(0, (now - Date.parse(iso)) / 60_000);
const clock = (m: number) => `${Math.floor(m)}:${String(Math.floor((m % 1) * 60)).padStart(2, "0")}`;

/**
 * The barista's tablet: one big card per order to make, oldest first, with a running timer. Tap an
 * item to tick it, tap "Ready" for the whole card; guest and waiter know at once. A screen can be
 * limited to some menu sections (a bar screen and a kitchen screen side by side): "Ready" then covers
 * what that screen shows, and the order is ready when every screen is done.
 */
export function BarApp({ session, branch, categories, initial }: Props) {
  const t = useT(barDict);
  const te = useT(errorsDict);
  const { locale } = useLocale();
  const toast = useToast();
  const router = useRouter();
  useBranch("bar", branch.id);
  const [board, setBoard] = useState(initial);
  const [now, setNow] = useState(() => Date.now());
  const [hidden, setHidden] = useState<number[]>([]);
  const [filterOpen, setFilterOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [audioReady, setAudioReady] = useState(true);
  /** Items being sent: shown as done at once, put back if the server refuses. */
  const [sending, setSending] = useState<Set<number>>(new Set());
  const requests = useMyRequests("bar");
  // The branch's fridges: the barista logs their temperatures.
  const [fridges, setFridges] = useState<TempFridge[]>([]);
  const [tempOpen, setTempOpen] = useState(false);
  const [tempBusy, setTempBusy] = useState(false);
  const loadFridges = useCallback(async () => {
    try {
      setFridges(await api<TempFridge[]>("/api/bar/fridges", { app: "bar" }));
    } catch {
      /* next round */
    }
  }, []);
  useEffect(() => {
    void loadFridges();
    const id = setInterval(loadFridges, 60_000);
    return () => clearInterval(id);
  }, [loadFridges]);
  const due = fridges.filter(needsReading).length;
  const fridgeAlert = fridges.some((f) => f.alert);
  const logTemp = async (locationId: number, temp: number) => {
    setTempBusy(true);
    try {
      const out = await api<{ outOfRange: boolean }>("/api/inventory/temps", { body: { locationId, temp }, app: "bar" });
      await loadFridges();
      return out;
    } catch (err) {
      toast.error(errorMessage(te, err));
      return null;
    } finally {
      setTempBusy(false);
    }
  };

  useEffect(() => {
    setAudioReady(chimeReady());
    try {
      const saved = JSON.parse(localStorage.getItem(FILTER_KEY) ?? "[]");
      if (Array.isArray(saved)) setHidden(saved.filter((x) => Number.isInteger(x)));
    } catch {
      /* everything is shown */
    }
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  // The tablet stays awake while the screen is open.
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    const wake = async () => {
      try {
        if (document.visibilityState === "visible") lock = await (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen") ?? null;
      } catch {
        /* not supported here */
      }
    };
    void wake();
    document.addEventListener("visibilitychange", wake);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      void lock?.release().catch(() => {});
    };
  }, []);

  const mine = useCallback((i: BarItem) => i.categoryId === null || !hidden.includes(i.categoryId), [hidden]);
  const visible = useMemo(() => board.orders.filter((o) => o.items.some((i) => mine(i) && !i.preparedAt && !sending.has(i.id))), [board.orders, mine, sending]);

  // A new order (or a new round) on this screen rings once.
  const seen = useRef(new Set(initial.orders.flatMap((o) => o.items.map((i) => i.id))));
  const mineRef = useRef(mine);
  mineRef.current = mine;
  const load = useCallback(async () => {
    try {
      const next = await api<BarBoard>("/api/bar/orders", { app: "bar" });
      const fresh = next.orders.flatMap((o) => o.items).filter((i) => !seen.current.has(i.id) && !i.preparedAt);
      for (const i of fresh) seen.current.add(i.id);
      if (fresh.some((i) => mineRef.current(i))) playChime("order");
      setBoard(next);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) router.refresh();
    }
  }, [router]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stream = useEventStream("/api/stream?app=bar", {
    onEvent: (e) => {
      if (e.type === "hr.request") return requests.onEvent();
      if (e.type === "stock.alert" || e.type === "stock.temp") return void loadFridges();
      if (!e.type.startsWith("order.")) return;
      clearTimeout(timer.current);
      timer.current = setTimeout(load, 120);
    },
    onReconnect: () => {
      void load();
      void loadFridges();
    },
  });
  useEffect(() => {
    const id = setInterval(load, 20_000); // safety net next to the stream
    return () => clearInterval(id);
  }, [load]);

  const mark = async (orderId: string, itemIds: number[], done: boolean): Promise<boolean> => {
    if (done) setSending((s) => new Set([...s, ...itemIds]));
    try {
      await api("/api/bar/prepared", { body: { orderId, itemIds, done }, app: "bar" });
      await load();
      return true;
    } catch (err) {
      toast.error(errorMessage(te, err));
      await load();
      return false;
    } finally {
      if (done) setSending((s) => new Set([...s].filter((x) => !itemIds.includes(x))));
    }
  };
  const title = (o: { type: BarOrder["type"]; table: string | null; drive: number | null; app?: BarOrder["app"]; ref?: string | null }) =>
    o.drive !== null ? t("driveN", { n: o.drive }) : o.app ? `${t(o.app)} #${o.ref ?? ""}` : o.table ? t("tableN", { label: o.table }) : o.type === "pickup" ? t("pickup") : o.type === "takeaway" ? t("takeaway") : t("dineIn");
  const finish = async (o: BarOrder) => {
    const ids = o.items.filter((i) => mine(i) && !i.preparedAt).map((i) => i.id);
    if (await mark(o.id, ids, true)) toast.success({ title: t("readyToast", { what: o.drive !== null ? title(o) : `${title(o)} · #${o.number}` }), duration: 2500 });
  };
  const oldest = visible.length ? minutes(visible[0].since, now) : 0;
  const toMake = visible.reduce((n, o) => n + o.items.filter((i) => mine(i) && !i.preparedAt && !sending.has(i.id)).reduce((a, i) => a + i.qty, 0), 0);
  const average = board.today.average;

  return (
    <div
      className="flex min-h-dvh flex-col"
      onPointerDown={() => {
        unlockChime();
        setTimeout(() => setAudioReady(chimeReady()), 150);
      }}
    >
      {!audioReady && (
        <button type="button" className="min-h-11 w-full bg-season px-4 text-center text-sm font-bold text-white">
          {t("tapForSound")}
        </button>
      )}
      <header className="sticky top-0 z-30 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-bg/95 px-4 pt-[max(12px,env(safe-area-inset-top))] pb-3 backdrop-blur md:px-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/cafeflow-icon-512.png" alt="CafeFlow" className="size-11 rounded-[11px]" />
        <div className="min-w-0">
          <p className="truncate text-[16px] font-bold">{t("title", { branch: pick(branch, "name", locale) })}</p>
          <p className="flex items-center gap-1.5 text-xs text-ink-3">
            <span className={cn("size-2 shrink-0 rounded-full", stream === "open" ? "animate-pulse bg-[#3ddc84]" : "bg-warning")} aria-hidden />
            {stream === "open" ? t("live") : t("reconnecting")} · {session.name}
          </p>
        </div>
        <div className="order-last flex w-full gap-2 md:order-none md:ms-4 md:w-auto">
          <Stat label={t("statOrders")} value={String(visible.length)} />
          <Stat label={t("statItems")} value={String(toMake)} />
          <Stat label={t("statOldest")} value={visible.length ? clock(oldest) : "—"} tone={oldest >= LATE ? "late" : oldest >= SLOW ? "slow" : undefined} />
          <Stat label={t("statAverage")} value={average === null ? "—" : clock(average / 60)} />
        </div>
        <div className="ms-auto flex items-center gap-1.5">
          <Tool icon={Undo2} label={t("recent")} onClick={() => setDoneOpen(true)} badge={board.done.length} action="recent" />
          <Tool icon={Thermometer} label={t("fridges")} onClick={() => setTempOpen(true)} badge={due} alert={due > 0} action="fridges" />
          <Tool icon={SlidersHorizontal} label={t("filter")} onClick={() => setFilterOpen(true)} dot={hidden.length > 0} action="filter" />
          <MyRequestsButton onClick={requests.open} unseen={requests.unseen} className="size-11 border border-line bg-field text-ink-2" />
          <ThemeToggle />
          <LocaleToggle />
          <Tool
            icon={LogOut}
            label={t("logout")}
            action="logout"
            onClick={async () => {
              await api("/api/auth/logout", { body: { app: "bar" } }).catch(() => null);
              router.refresh();
            }}
          />
        </div>
      </header>
      {requests.sheet}
      {due > 0 && (
        <button type="button" onClick={() => setTempOpen(true)} className={cn("flex min-h-11 w-full items-center justify-center gap-2 px-4 text-[14px] font-bold", fridgeAlert ? "bg-danger text-white" : "bg-warning-soft text-warning")} data-fridges-due={due}>
          <Thermometer className="size-4" aria-hidden />
          {fridgeAlert ? t("fridgesAlert") : t("fridgesDue", { n: due })}
          <span className={cn("rounded-full px-2.5 py-0.5 text-[12px]", fridgeAlert ? "bg-white/20" : "bg-warning text-black")}>{t("fridgesLogNow")}</span>
        </button>
      )}

      {visible.length === 0 ? (
        <div className="grid flex-1 place-items-center px-6 text-center">
          <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="ai-host">
            <span className="mx-auto grid size-28 place-items-center rounded-full bg-action-soft text-success-ink">
              <Coffee className="size-14" strokeWidth={1.6} aria-hidden />
            </span>
            <p className="mt-6 text-3xl font-bold">{t("empty")}</p>
            <p className="mt-2 text-ink-3">{t("emptyHint", { n: board.today.made })}</p>
          </motion.div>
        </div>
      ) : (
        <main className="grid flex-1 grid-cols-1 content-start gap-4 p-4 sm:grid-cols-2 md:p-6 lg:grid-cols-3 2xl:grid-cols-4" data-bar-board>
          <AnimatePresence mode="popLayout" initial={false}>
            {visible.map((o) => (
              <Ticket key={o.id} order={o} title={title(o)} now={now} mine={mine} sending={sending} onToggle={(i) => void mark(o.id, [i.id], !i.preparedAt)} onReady={() => void finish(o)} />
            ))}
          </AnimatePresence>
        </main>
      )}

      <Dialog
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title={t("filter")}
        description={t("filterHint")}
        footer={
          <Button variant="secondary" block onClick={() => save([])} disabled={!hidden.length}>
            {t("showAll")}
          </Button>
        }
      >
        <div className="grid grid-cols-2 gap-2">
          {categories.map((c) => {
            const on = !hidden.includes(c.id);
            return (
              <button key={c.id} type="button" aria-pressed={on} data-category={c.id} onClick={() => save(on ? [...hidden, c.id] : hidden.filter((x) => x !== c.id))} className={cn("flex min-h-12 items-center gap-2 rounded-2xl border px-3 text-start text-sm font-semibold transition-colors", on ? "border-season bg-season-soft text-season-ink" : "border-line text-ink-3")}>
                <span className={cn("grid size-5 shrink-0 place-items-center rounded-full border-2 transition-colors", on ? "border-season bg-season text-white" : "border-line-strong")}>{on && <Check className="size-3" strokeWidth={4} aria-hidden />}</span>
                {pick(c, "name", locale)}
              </button>
            );
          })}
        </div>
      </Dialog>

      <Dialog open={tempOpen} onClose={() => setTempOpen(false)} title={t("fridges")} description={t("fridgesHint")}>
        <TempLogger fridges={fridges} busy={tempBusy} save={logTemp} />
      </Dialog>

      <Dialog open={doneOpen} onClose={() => setDoneOpen(false)} title={t("recent")} description={t("recentHint")}>
        {board.done.length === 0 ? (
          <p className="py-8 text-center text-ink-3">{t("recentNone")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {board.done.map((d) => (
              <li key={d.id} data-done={d.id} className="flex items-center gap-3 rounded-2xl border border-line p-3">
                <div className="min-w-0 flex-1">
                  <p className="font-bold">
                    {title(d)} {d.drive === null && <span className="font-normal text-ink-3">#{d.number}</span>}
                  </p>
                  <p className="truncate text-sm text-ink-2">{d.items.map((i) => `${i.qty > 1 ? `${i.qty}× ` : ""}${pick(i, "name", locale)}`).join("، ")}</p>
                </div>
                <span className="tabular shrink-0 text-xs text-ink-3">{t("agoMin", { n: Math.floor(minutes(d.at, now)) })}</span>
                <Button size="sm" variant="secondary" data-action="take-back" onClick={async () => (await mark(d.id, d.itemIds, false)) && setDoneOpen(false)}>
                  {t("takeBack")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </div>
  );

  function save(list: number[]) {
    setHidden(list);
    try {
      localStorage.setItem(FILTER_KEY, JSON.stringify(list));
    } catch {
      /* this visit only */
    }
  }
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "slow" | "late" }) {
  return (
    <div className="min-w-0 flex-1 rounded-2xl border border-line bg-surface px-3 py-1.5 md:min-w-24">
      <p className="truncate text-[11px] text-ink-3">{label}</p>
      <p className={cn("tabular text-lg leading-tight font-bold", tone === "late" ? "text-danger-ink" : tone === "slow" ? "text-warning" : "")}>{value}</p>
    </div>
  );
}

function Tool({ icon: Icon, label, onClick, badge = 0, dot = false, alert = false, action }: { icon: LucideIcon; label: string; onClick: () => void; badge?: number; dot?: boolean; alert?: boolean; action: string }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} data-action={action} className="relative grid size-11 shrink-0 place-items-center rounded-full border border-line bg-field text-ink-2 hover:text-ink">
      <Icon className="size-[18px] rtl:[&.ai-drive]:-scale-x-100" aria-hidden />
      {badge > 0 && <span className={cn("tabular absolute -end-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-bold", alert ? "bg-danger text-white" : "bg-control text-ink")}>{badge}</span>}
      {dot && <span className="absolute end-0 top-0 size-3 rounded-full border-2 border-bg bg-season" aria-hidden />}
    </button>
  );
}

function Ticket({ order, title, now, mine, sending, onToggle, onReady }: { order: BarOrder; title: string; now: number; mine: (i: BarItem) => boolean; sending: Set<number>; onToggle: (i: BarItem) => void; onReady: () => void }) {
  const t = useT(barDict);
  const { locale } = useLocale();
  const items = order.items.filter(mine);
  const elsewhere = order.items.filter((i) => !mine(i) && !i.preparedAt).length;
  const m = minutes(order.since, now);
  const tone = m >= LATE ? "late" : m >= SLOW ? "slow" : "ok";
  const round = order.items.some((i) => i.preparedAt && Date.parse(i.preparedAt) < Date.parse(order.since));
  return (
    <motion.article
      layout
      data-ticket={order.id}
      data-tone={tone}
      initial={{ opacity: 0, y: -60, scale: 0.85, rotateX: 25 }}
      animate={{ opacity: 1, y: 0, scale: 1, rotateX: 0 }}
      exit={{ opacity: 0, y: -90, scale: 0.8, transition: { duration: 0.28, ease: "easeIn" } }}
      transition={{ type: "spring", stiffness: 320, damping: 28 }}
      className={cn("flex flex-col overflow-hidden rounded-[26px] border-2 bg-surface shadow-card transition-colors duration-700", tone === "late" ? "border-danger" : tone === "slow" ? "border-warning" : "border-line")}
    >
      <header className={cn("flex items-center gap-3 px-4 py-3 transition-colors duration-700", tone === "late" ? "bg-danger text-white" : tone === "slow" ? "bg-warning text-black" : "bg-control")}>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-[24px] leading-tight font-black">
            {order.drive !== null && <CarFront className={cn("size-7 shrink-0", tone === "ok" && "text-info-ink")} aria-hidden />}
            <span className="truncate">{title}</span>
          </p>
          <p className={cn("text-[13px] font-semibold", tone === "ok" ? "text-ink-3" : "opacity-80")}>
            {order.drive !== null ? t("driveThru") : `#${order.number}${order.source === "qr" ? " · QR" : ""}`}
            {order.guest && ` · ${order.guest}`}
            {round && ` · ${t("extra")}`}
          </p>
        </div>
        <span className={cn("tabular rounded-2xl px-3 py-1.5 text-[22px] leading-none font-black", tone === "ok" ? "bg-bg text-ink" : "bg-black/20", tone === "late" && "animate-pulse")} dir="ltr" suppressHydrationWarning>
          {clock(m)}
        </span>
      </header>
      {order.car && (
        <p className="flex items-center gap-2 border-b border-line bg-info-soft px-4 py-2 text-[15px] font-bold text-info-ink">
          <CarFront className="size-4 shrink-0" aria-hidden />
          {order.car}
        </p>
      )}
      {order.note && <p className="border-b border-line bg-season-soft px-4 py-2.5 text-[15px] font-bold text-season-ink">“{order.note}”</p>}
      <ul className="flex-1 divide-y divide-line">
        {items.map((i) => {
          const done = !!i.preparedAt || sending.has(i.id);
          const detail = [i.size && (locale === "ar" ? i.size.nameAr : i.size.nameEn), ...i.options.map((o) => (locale === "ar" ? o.nameAr : o.nameEn))].filter(Boolean) as string[];
          return (
            <li key={i.id}>
              <button type="button" data-item={i.id} aria-pressed={done} onClick={() => onToggle(i)} className="flex w-full items-start gap-3 px-4 py-3 text-start active:bg-control">
                <span className={cn("tabular grid size-11 shrink-0 place-items-center rounded-2xl text-[20px] font-black transition-colors duration-300", done ? "bg-action text-white" : i.qty > 1 ? "bg-season text-white" : "bg-control text-ink")}>
                  {done ? (
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path className="draw-check" d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  ) : (
                    i.qty
                  )}
                </span>
                <span className={cn("min-w-0 flex-1 transition-opacity duration-300", done && "opacity-40")}>
                  <span className={cn("block text-[19px] leading-snug font-bold", done && "line-through")}>{pick(i, "name", locale)}</span>
                  {detail.length > 0 && (
                    <span className="mt-1 flex flex-wrap gap-1">
                      {detail.map((d, k) => (
                        <span key={k} className="rounded-full bg-control px-2 py-0.5 text-[13px] font-semibold text-ink-2">
                          {d}
                        </span>
                      ))}
                    </span>
                  )}
                  {i.note && <span className="mt-1.5 block rounded-xl bg-season-soft px-2.5 py-1 text-[15px] font-bold text-season-ink">“{i.note}”</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {elsewhere > 0 && <p className="px-4 pb-1 text-center text-[13px] text-ink-3">{t("elsewhere", { n: elsewhere })}</p>}
      <div className="p-3">
        <button type="button" data-action="ready" onClick={onReady} className="btn-live flex h-[74px] w-full items-center justify-center gap-3 rounded-[20px] bg-action text-[26px] font-black text-white">
          <Check className="size-8" strokeWidth={3.2} aria-hidden />
          {t("ready")}
        </button>
      </div>
    </motion.article>
  );
}
