"use client";

import { Boxes, ClipboardList, Croissant, Factory, Inbox, LogOut, Minus, PackagePlus, Plus, Send, Thermometer, Trash2 } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { PortalProvider, usePortal } from "@/components/portal/portal-context";
import { LocaleToggle, ThemeToggle, useToast } from "@/components/ui";
import { addDaysIso, ammanToday, fmtQty, timeAgo, type Unit } from "@/components/inventory/format";
import { ProductionCheck } from "@/components/inventory/production-check";
import { DoneCheck, ItemPicker, NumField, useLiveRefresh, type CatalogItem } from "@/components/inventory/shared";
import { invDict } from "@/i18n/dictionaries/inventory";
import { portalsDict } from "@/i18n/dictionaries/portals";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { parseAmount } from "@/lib/money";
import { spring } from "@/lib/motion";
import { useBranch } from "@/lib/use-branch";
import { MyRequestsButton, useMyRequests } from "@/components/hr/my-requests";
import { SendTab, type SendBatch, type SendPlan, type SendSite } from "./send-tab";
import { LevelsTab } from "./levels-tab";
import { RequestsTab } from "./requests-tab";
import type { OrderWire } from "@/components/admin/bakery-order";
import { chime, unlockAudio } from "@/components/pos/lib/sound";
import type { BakeryStockItem } from "@/components/inventory/bakery-stock";
import { StockBrowser } from "@/components/inventory/stock-browser";
import { useStockCall } from "./use-stock-call";
import { TempLogger } from "@/components/inventory/temp-logger";

type Site = { id: number; nameAr: string; nameEn: string; kind: "store" | "kitchen" };
type Location = { id: number; nameAr: string; nameEn: string; type: string; tempMin: number | null; tempMax: number | null };
type Fridge = { id: number; nameAr: string; nameEn: string; tempMin: number | null; tempMax: number | null; last: { temp: number; at: string; outOfRange: boolean } | null; state: string; alert: { id: number } | null };
type Incoming = { id: number; sentAt: string; note: string | null; driverName?: string | null; driverPlate?: string | null; driverPhone?: string | null; from: { nameAr: string; nameEn: string }; lines: { id: number; itemId: number; item: { nameAr: string; nameEn: string; baseUnit: Unit } }[] }; // no qtySent: received blind
type Data = {
  locations: Location[];
  fridges: Fridge[];
  incoming: Incoming[];
  catalog: CatalogItem[];
  suppliers: { id: number; name: string; items: { itemId: number }[] }[];
  preps: { outputItemId: number; yieldQty: number; lines: { itemId: number; qty: number; nameAr: string; nameEn: string; baseUnit: Unit; track: boolean }[] }[];
  runs: { id: number; nameAr: string; nameEn: string; baseUnit: Unit; qty: number; createdAt: string; withoutRecipe: boolean }[];
  /** Other sites this one can send a transfer to. */
  dests: SendSite[];
  /** Positive batches per location (source for transfers, FIFO by expiry). */
  stock: SendBatch[];
  /** The bakery's dispatch plan (kitchen sites only). */
  plan: SendPlan;
  /** On hand per item at this site. */
  onHand: Record<number, number>;
  /** Locations with an open count request from the owner. */
  requested: number[];
  /** The bakery: its stock, to keep up to date. A branch: the bakery's stock, to see what it has. */
  levels: BakeryStockItem[];
  /** The bakery: what the branches asked for. */
  orders: OrderWire[];
};
type Tab = "levels" | "requests" | "bakery" | "count" | "receive" | "send" | "waste" | "temp" | "produce";

/** Typed in kg / L for g / ml items. */
const bigFactor = (u: Unit) => (u === "pcs" ? 1 : 1000);

/** Blind phone app of the stock and bakery portals. The bakery also produces and dispatches. */
type Focus = { id: number; state: "open" | "received" | "cancelled" | "other" } | null;

export function StockApp(props: { portal: "stock" | "bakery"; session: { name: string }; site: Site; data: Data; focus?: Focus }) {
  return (
    <PortalProvider portal={props.portal}>
      <Screen {...props} />
    </PortalProvider>
  );
}

function Screen({ portal, session, site, data, focus = null }: { portal: "stock" | "bakery"; session: { name: string }; site: Site; data: Data; focus?: Focus }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const router = useRouter();
  const tp = useT(portalsDict);
  useBranch(portal, site.id);
  const bakery = portal === "bakery";
  const canManage = bakery;
  const all: Record<Tab, { label: string; icon: ReactNode }> = {
    levels: { label: t("tabLevels"), icon: <Boxes className="size-5" /> },
    requests: { label: t("tabRequests"), icon: <Inbox className="size-5" /> },
    bakery: { label: t("tabBakery"), icon: <Croissant className="size-5" /> },
    produce: { label: t("tabProduce"), icon: <Factory className="size-5" /> },
    send: { label: t("tabSend"), icon: <Send className="size-5 rtl:-scale-x-100" /> },
    count: { label: t("tabCount"), icon: <ClipboardList className="size-5" /> },
    receive: { label: t("tabReceive"), icon: <PackagePlus className="size-5" /> },
    waste: { label: t("tabWaste"), icon: <Trash2 className="size-5" /> },
    temp: { label: t("tabTemp"), icon: <Thermometer className="size-5" /> },
  };
  // The bakery's account is first of all its stock keeper; a branch also sees what the bakery has.
  const order: Tab[] = bakery ? ["levels", "requests", "produce", "send", "count", "receive", "waste", "temp"] : ["count", "receive", "waste", "temp", "bakery"];
  const openRequests = data.orders.filter((o) => o.status === "open").length;
  const toast = useToast();
  const tabs = order.map((key) => ({ key, ...all[key] }));
  const [tab, setTab] = useState<Tab>(focus ? "receive" : order[0]);
  const requests = useMyRequests(portal);
  useLiveRefresh(usePortal().stream, (e) => {
    if (e.type === "hr.request") requests.onEvent();
    // A branch asked the bakery for stock: ring and say which branch.
    if (bakery && e.type === "stock.order" && e.status === "open") {
      chime();
      const from = data.dests.find((d) => d.id === e.orderBranchId);
      toast.info({ title: t("rqNewToast", { branch: from ? pick(from, "name", locale) : "" }), duration: 8000 });
    }
    return e.type === "stock.transfer" || e.type === "stock.alert" || e.type === "stock.temp" || e.type === "stock.request" || e.type === "stock.changed" || e.type === "stock.order";
  });

  return (
    // Fixed-height frame: the header never moves, only <main> scrolls (tab toolbars stick to its top).
    // The first tap unlocks sound (browsers need a gesture), so a new request can chime.
    <div className="flex h-dvh flex-col overflow-hidden" onPointerDown={unlockAudio}>
      <header className="z-30 flex shrink-0 items-center gap-3 border-b border-line bg-bg px-4 pt-[max(10px,env(safe-area-inset-top))] pb-2.5 md:px-8">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/cafeflow-icon-512.png" alt="CafeFlow" className="size-9 rounded-[9px]" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-bold">{pick(site, "name", locale)}</p>
          <p className="truncate text-[11px] text-ink-3">
            {tp(`name_${portal}`)} · {session.name}
          </p>
        </div>
        <MyRequestsButton onClick={requests.open} unseen={requests.unseen} className="size-10 text-ink-3 hover:bg-control hover:text-ink" />
        <ThemeToggle />
        <LocaleToggle />
        <button
          type="button"
          aria-label={t("signOut")}
          onClick={async () => {
            await api("/api/auth/logout", { body: { app: portal } }).catch(() => null);
            router.refresh();
          }}
          className="flex size-10 items-center justify-center rounded-full text-ink-3 hover:bg-control hover:text-ink"
        >
          <LogOut className="size-4 rtl:-scale-x-100" aria-hidden />
        </button>
      </header>

      <AnimatePresence mode="wait" initial={false}>
        <motion.main key={tab} id="stock-scroll" className="min-h-0 flex-1 overflow-x-clip overflow-y-auto pb-[calc(76px+env(safe-area-inset-bottom))]" initial={{ opacity: 0, x: locale === "ar" ? -24 : 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: locale === "ar" ? 24 : -24 }} transition={{ type: "spring", stiffness: 320, damping: 32 }}>
          {tab === "levels" && <LevelsTab rows={data.levels} />}
          {tab === "requests" && <RequestsTab orders={data.orders} onHand={data.onHand} />}
          {tab === "bakery" && <BakeryView rows={data.levels} />}
          {tab === "count" && <CountTab site={site} session={session} data={data} />}
          {tab === "receive" && <ReceiveTab canManage={canManage} data={data} focus={focus} />}
          {tab === "send" && <SendTab site={site} dests={data.dests} locations={data.locations} stock={data.stock} plan={data.plan} />}
          {tab === "waste" && <WasteTab data={data} />}
          {tab === "temp" && <TempTab data={data} />}
          {tab === "produce" && <ProduceTab canManage={canManage} data={data} />}
        </motion.main>
      </AnimatePresence>

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-sheet/95 pb-[env(safe-area-inset-bottom)] backdrop-blur" aria-label={t("stockApp")}>
        <div className="mx-auto grid max-w-3xl" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
          {tabs.map((x) => (
            <button key={x.key} type="button" onClick={() => setTab(x.key)} aria-current={tab === x.key ? "page" : undefined} className={cn("relative flex h-[66px] flex-col items-center justify-center gap-1 text-[11px] font-semibold", tab === x.key ? "text-ink" : "text-ink-4")}>
              {tab === x.key && <motion.span layoutId="stock-tab" transition={spring.thumb} className="absolute inset-x-3 top-0 h-[3px] rounded-full bg-season" />}
              <span className={cn(tab === x.key && "text-season-ink")} aria-hidden>
                {x.icon}
              </span>
              {x.label}
              {x.key === "requests" && openRequests > 0 && <span className="absolute top-2 end-[calc(50%-20px)] flex size-[18px] items-center justify-center rounded-full bg-danger text-[10px] text-white" data-requests-badge={openRequests}>{openRequests}</span>}
              {x.key === "receive" && data.incoming.length > 0 && <span className="absolute top-2 end-[calc(50%-20px)] flex size-[18px] items-center justify-center rounded-full bg-season text-[10px] text-white">{data.incoming.length}</span>}
              {x.key === "temp" && data.fridges.some((f) => f.alert) && <span className="inv-blink absolute top-2.5 end-[calc(50%-16px)] size-2.5 rounded-full bg-danger" aria-hidden />}
            </button>
          ))}
        </div>
      </nav>
      {requests.sheet}
    </div>
  );
}

// --- the bakery's stock, seen from a branch -----------------------------------------------------

function BakeryView({ rows }: { rows: BakeryStockItem[] }) {
  const t = useT(invDict);
  return (
    <div className="mx-auto max-w-3xl px-4 pt-4 md:px-8" data-bakery-view>
      <h1 className="text-[22px] font-bold">{t("bkTitle")}</h1>
      <p className="mt-0.5 mb-3 text-[13px] text-ink-3">{t("bkBranchHint")}</p>
      <div className="pb-6">
        <StockBrowser rows={rows} />
      </div>
    </div>
  );
}

// --- count (StockCount.dc.html) ----------------------------------------------------------------

/** The server sends the sheet without the expected qty: staff always count blind. */
type SheetRow = { itemId: number; nameAr: string; nameEn: string; baseUnit: Unit };

const unitLabel = (u: Unit, t: (k: "u_pcs" | "u_kg" | "u_l") => string) => (u === "pcs" ? t("u_pcs") : u === "g" ? t("u_kg") : t("u_l"));

/**
 * Blind quantity entry: starts empty, + counts up from 0, or type the number (kg / L for g / ml).
 * "None" confirms zero in one tap. undefined = not counted yet.
 */
function BlindQty({ unit, value, onChange, label, noneLabel, size = "lg" }: { unit: Unit; value: number | undefined; onChange: (v: number | undefined) => void; label: string; noneLabel: string; size?: "lg" | "sm" }) {
  const t = useT(invDict);
  const [draft, setDraft] = useState<string | null>(null);
  const f = bigFactor(unit);
  const step = unit === "pcs" ? 1 : 100;
  const has = value !== undefined;
  const set = (v: number) => onChange(Math.max(0, Math.round(v * 100) / 100));
  const btn = size === "lg" ? "size-12 rounded-[14px]" : "size-10 rounded-[12px]";
  return (
    <div className="flex items-center gap-2">
      <motion.button whileTap={{ scale: 0.85 }} type="button" aria-label="−" disabled={!has || value === 0} onClick={() => set((value ?? 0) - step)} className={cn("flex shrink-0 items-center justify-center border border-line-strong bg-field-2 text-ink disabled:opacity-35", btn)}>
        <Minus className="size-5" aria-hidden />
      </motion.button>
      <div className="min-w-0 flex-1 text-center">
        <input
          inputMode="decimal"
          dir="ltr"
          aria-label={label}
          value={draft ?? (has ? String(Math.round((value / f) * 1000) / 1000) : "")}
          placeholder="؟"
          onBlur={() => setDraft(null)}
          onChange={(e) => {
            const raw = e.target.value.replace(",", ".");
            setDraft(e.target.value);
            if (raw === "") onChange(undefined);
            else if (Number.isFinite(Number(raw))) set(Number(raw) * f);
          }}
          className={cn("tabular w-full bg-transparent text-center font-bold outline-none placeholder:text-ink-4", size === "lg" ? "text-[26px]" : "text-[18px]")}
        />
        <p className="text-[11px] text-ink-4">{unitLabel(unit, t)}</p>
      </div>
      <motion.button whileTap={{ scale: 0.85 }} type="button" aria-label="+" onClick={() => set((value ?? 0) + step)} className={cn("flex shrink-0 items-center justify-center bg-action text-white", btn)}>
        <Plus className="size-5" aria-hidden />
      </motion.button>
      {!has && (
        <motion.button whileTap={{ scale: 0.9 }} type="button" onClick={() => set(0)} className="h-9 shrink-0 rounded-full border border-line-3 px-3 text-[12px] font-semibold whitespace-nowrap text-ink-2 hover:border-line-hover" data-action="confirm-none">
          {noneLabel}
        </motion.button>
      )}
    </div>
  );
}

function CountTab({ site, session, data }: { site: Site; session: { name: string }; data: Data }) {
  const { portal } = usePortal();
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useStockCall();
  const locs = data.locations;
  const wanted = new Set(data.requested);
  // Start on a location the owner asked for, if any.
  const [locIdx, setLocIdx] = useState(() => Math.max(0, locs.findIndex((l) => wanted.has(l.id))));
  const [sheet, setSheet] = useState<SheetRow[] | null>(null);
  const [counts, setCounts] = useState<Record<number, number>>({});
  const [done, setDone] = useState<{ loc: string; items: number } | null>(null);
  const loc = locs[locIdx];
  const locId = loc?.id;
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // By id: a live refresh brings new objects, which must not wipe what was already counted.
  useEffect(() => {
    if (locId === undefined) return;
    let live = true;
    setSheet(null);
    setCounts({});
    setFailed(false);
    api<SheetRow[]>(`/api/inventory/count-sheet?location=${locId}`, { app: portal })
      .then((rows) => live && setSheet(rows))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [locId, portal, attempt]);

  const rows = sheet ?? [];
  const counted = rows.filter((r) => r.itemId in counts).length;
  const total = rows.length;
  const all = total > 0 && counted === total;
  const setCount = (itemId: number, v: number | undefined) =>
    setCounts((c) => {
      const next = { ...c };
      if (v === undefined) delete next[itemId];
      else next[itemId] = v;
      return next;
    });
  const retry = () => setAttempt((n) => n + 1);
  const submit = async () => {
    if (!all || !loc) return;
    const out = await call("/api/inventory/counts", { locationId: loc.id, blind: true, lines: rows.map((r) => ({ itemId: r.itemId, counted: counts[r.itemId] })) });
    if (out) setDone({ loc: pick(loc, "name", locale), items: rows.length });
  };

  if (done) {
    return (
      <motion.div initial={{ opacity: 0, x: -30 }} animate={{ opacity: 1, x: 0 }} transition={{ type: "spring", stiffness: 260, damping: 30 }} className="mx-auto flex min-h-[calc(100dvh-150px)] max-w-xl flex-col items-center gap-3.5 px-5 py-8 text-center">
        <div className="flex-1" />
        <DoneCheck size={96} label={<span className="text-[24px]">{t("countSent")}</span>} />
        <p className="text-[14px] leading-7 text-ink-2">{t("countSentHint")}</p>
        <div className="flex w-full flex-col gap-2 rounded-tile border border-line-2 bg-field p-3.5 text-[14px]">
          <div className="flex justify-between">
            <span className="text-ink-3">{t("location")}</span>
            <span>{done.loc}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-ink-3">{t("itemsCounted")}</span>
            <span className="tabular">{done.items}</span>
          </div>
        </div>
        <div className="flex-1" />
        <motion.button
          whileTap={{ scale: 0.97 }}
          type="button"
          onClick={() => {
            setDone(null);
            setLocIdx((i) => (i + 1) % Math.max(1, locs.length));
          }}
          className="h-[52px] w-full rounded-full border border-line-strong bg-raised text-[15px] font-bold"
        >
          {t("countAnother")}
        </motion.button>
      </motion.div>
    );
  }

  return (
    <div className="flex flex-col">
      <div className="sticky top-0 z-10 flex flex-col gap-2.5 border-b border-line bg-bg/95 px-4 pt-4 pb-3 backdrop-blur md:px-8">
        <div>
          <p className="text-[12px] text-ink-3">{t("countHeader", { site: pick(site, "name", locale), name: session.name })}</p>
          <h1 className="text-[22px] font-bold">{t("countTitle")}</h1>
          <p className="text-[12px] text-ink-3">{t("countBlindHint")}</p>
        </div>
        {wanted.size > 0 && (
          <p className="rounded-[12px] border border-season/50 bg-season-surface px-3 py-2 text-[13px] font-semibold text-season-ink">
            {t("requestedHere")}: {locs.filter((l) => wanted.has(l.id)).map((l) => pick(l, "name", locale)).join(locale === "ar" ? "، " : ", ")}
          </p>
        )}
        {failed && (
          <p role="alert" className="flex items-center justify-between gap-3 rounded-[12px] border border-danger bg-danger-soft px-3 py-2 text-[13px] font-semibold text-danger-ink">
            {t("sheetFailed")}
            <button type="button" onClick={retry} className="min-h-10 rounded-full border border-current px-4">
              {t("tryAgain")}
            </button>
          </p>
        )}
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 md:-mx-8 md:px-8">
          {locs.map((l, i) => (
            <motion.button whileTap={{ scale: 0.95 }} key={l.id} type="button" onClick={() => setLocIdx(i)} aria-pressed={i === locIdx} className={cn("relative h-9 shrink-0 rounded-full border px-3.5 text-[13px] font-semibold whitespace-nowrap", i === locIdx ? "border-season text-white" : "border-line-3")}>
              {i === locIdx && <motion.span layoutId="count-loc" transition={spring.thumb} className="absolute inset-0 rounded-full bg-season" />}
              <span className="relative">{pick(l, "name", locale)}</span>
              {wanted.has(l.id) && <span className="absolute -top-0.5 -end-0.5 size-2.5 rounded-full bg-danger ring-2 ring-bg" aria-label={t("requestedHere")} />}
            </motion.button>
          ))}
        </div>
        <div>
          <div className="mb-1.5 flex justify-between text-[12px] text-ink-3">
            <span>{t("progress", { done: counted, total })}</span>
            <span className="tabular">{total ? Math.round((counted / total) * 100) : 0}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-control">
            <motion.div className="h-full origin-left rounded-full bg-action rtl:origin-right" animate={{ scaleX: total ? counted / total : 0 }} transition={{ type: "spring", stiffness: 260, damping: 22 }} />
          </div>
        </div>
      </div>

      <div className="grid gap-2.5 px-4 pt-3 pb-28 sm:grid-cols-2 md:px-8 lg:grid-cols-3 2xl:grid-cols-4">
        {sheet === null && <p className="col-span-full py-10 text-center text-ink-3">…</p>}
        {sheet !== null && rows.length === 0 && <p className="col-span-full py-10 text-center text-ink-3">{t("noCountItems")}</p>}
        {rows.map((r, k) => {
          const has = r.itemId in counts;
          return (
            <motion.div key={`${loc?.id}-${r.itemId}`} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 300, damping: 28, delay: Math.min(k, 10) * 0.06 }} className={cn("rounded-[18px] border bg-sheet p-3.5 transition-colors", has ? "border-action/40" : "border-line")}>
              <div className="flex items-start justify-between gap-2.5">
                <p className="min-w-0 text-[15px] font-bold">{pick(r, "name", locale)}</p>
                <AnimatePresence>
                  {has && (
                    <motion.span initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }} transition={{ type: "spring", stiffness: 500, damping: 18 }} className="shrink-0 rounded-full bg-action-soft px-2.5 py-1 text-[12px] font-bold whitespace-nowrap text-success-ink">
                      {t("countedMark")}
                    </motion.span>
                  )}
                </AnimatePresence>
              </div>
              <div className="mt-3">
                <BlindQty unit={r.baseUnit} value={counts[r.itemId]} onChange={(v) => setCount(r.itemId, v)} label={pick(r, "name", locale)} noneLabel={t("confirmNone")} />
              </div>
            </motion.div>
          );
        })}
      </div>

      <div className="fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-20 mx-auto max-w-xl px-4">
        <motion.button whileTap={{ scale: 0.97 }} type="button" onClick={submit} disabled={!all || busy} className={cn("h-[54px] w-full rounded-full text-[15px] font-bold transition-colors", all ? "bg-action text-white" : "bg-chip text-ink-3")} data-action="send-count">
          {all ? t("sendCount") : t("countAll", { done: counted, total })}
        </motion.button>
      </div>
    </div>
  );
}

// --- receive -----------------------------------------------------------------------------------

function ReceiveTab({ canManage, data, focus = null }: { canManage: boolean; data: Data; focus?: Focus }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useStockCall();
  const [got, setGot] = useState<Record<number, number>>({});
  const [doneId, setDoneId] = useState<number | null>(null);
  const [form, setForm] = useState({ supplierId: null as number | null, invoice: "", itemId: null as number | null, qty: "", price: "", expiry: "" });
  const [saved, setSaved] = useState(false);
  const confirm = async (x: Incoming) => {
    if (!x.lines.every((l) => l.id in got)) return;
    const out = await call(`/api/inventory/transfers/${x.id}/receive`, { lines: x.lines.map((l) => ({ lineId: l.id, qtyReceived: got[l.id] })) });
    if (out) setDoneId(x.id);
  };
  const item = data.catalog.find((c) => c.id === form.itemId);
  const save = async () => {
    if (!form.itemId || parseAmount(form.price) === null) return; // an unreadable price must not become zero
    const out = await call("/api/inventory/receive", { supplierId: form.supplierId, invoiceNo: form.invoice || null, lines: [{ itemId: form.itemId, qty: Number(form.qty), unitPrice: parseAmount(form.price)!, expiresOn: form.expiry || null }] });
    if (out) {
      setSaved(true);
      setTimeout(() => {
        setSaved(false);
        setForm({ supplierId: form.supplierId, invoice: form.invoice, itemId: null, qty: "", price: "", expiry: "" });
      }, 1500);
    }
  };
  return (
    <div className="flex flex-col gap-4 p-4 md:px-8">
      <div>
        <h1 className="text-[22px] font-bold">{t("incomingTransfers")}</h1>
        <p className="text-[12px] text-ink-3">{t("receiveBlindHint")}</p>
      </div>
      {focus && focus.state !== "open" && (
        <p className="rounded-tile border border-warning/40 bg-warning-soft p-3 text-center text-[14px] font-semibold text-warning" data-scan-state={focus.state}>
          {t(focus.state === "received" ? "scanReceived" : focus.state === "cancelled" ? "scanCancelled" : "scanOther")}
        </p>
      )}
      {data.incoming.length === 0 && doneId === null && <p className="rounded-tile border border-line bg-sheet p-5 text-center text-[14px] text-ink-3">{t("noIncoming")}</p>}
      <AnimatePresence initial={false}>
        {[...data.incoming].sort((a, b) => Number(b.id === focus?.id) - Number(a.id === focus?.id)).map((x) => (
          <motion.section key={x.id} layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }} className={cn("overflow-hidden rounded-[18px] border bg-sheet", x.id === focus?.id ? "border-season ring-2 ring-season/40" : "border-info/40")} data-transfer-id={x.id} data-scanned={x.id === focus?.id || undefined}>
            {x.id === focus?.id && doneId !== x.id && <p className="bg-season-soft px-4 py-2 text-[13px] font-semibold text-season-ink">{t("scanFocusHint")}</p>}
            {doneId === x.id ? (
              <DoneCheck size={70} label={t("receivedWaitManager")} />
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
                  <div>
                    <p className="text-[15px] font-bold">
                      {t("from")} {pick(x.from, "name", locale)}
                    </p>
                    <p className="text-[12px] text-ink-4">
                      {timeAgo(x.sentAt, t, locale)}
                      {x.note ? ` · ${x.note}` : ""}
                    </p>
                    {x.driverName && <p className="text-[12px] font-semibold text-ink-2" data-incoming-driver>{t("driverLine", { name: x.driverName, plate: `⁦${x.driverPlate ?? "—"}⁩`, phone: `⁦${x.driverPhone ?? "—"}⁩` })}</p>}
                  </div>
                  <span className="relative rounded-full bg-info-soft px-2.5 py-1 text-[12px] font-semibold text-info-ink">
                    <span className="inv-pulse absolute inset-0 rounded-full bg-info/25" aria-hidden />
                    <span className="relative">{t("inTransit")}</span>
                  </span>
                </div>
                {x.lines.map((l) => (
                  <div key={l.id} className="flex flex-col gap-2 border-b border-line px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
                    <span className="min-w-0 flex-1 text-[14px] font-semibold">{pick(l.item, "name", locale)}</span>
                    <div className="sm:w-[340px]">
                      <BlindQty
                        size="sm"
                        unit={l.item.baseUnit}
                        value={got[l.id]}
                        label={pick(l.item, "name", locale)}
                        noneLabel={t("notArrived")}
                        onChange={(v) =>
                          setGot((g) => {
                            const next = { ...g };
                            if (v === undefined) delete next[l.id];
                            else next[l.id] = v;
                            return next;
                          })
                        }
                      />
                    </div>
                  </div>
                ))}
                <div className="p-3">
                  {(() => {
                    const n = x.lines.filter((l) => l.id in got).length;
                    const ready = n === x.lines.length;
                    return (
                      <motion.button whileTap={{ scale: 0.97 }} type="button" disabled={busy || !ready} onClick={() => confirm(x)} className={cn("h-[50px] w-full rounded-full text-[15px] font-bold transition-colors", ready ? "bg-action text-white" : "bg-chip text-ink-3")} data-action="confirm-transfer">
                        {ready ? t("confirmReceipt") : t("countAll", { done: n, total: x.lines.length })}
                      </motion.button>
                    );
                  })()}
                </div>
              </>
            )}
          </motion.section>
        ))}
      </AnimatePresence>

      {canManage && (
      <>
      <h2 className="mt-2 text-[18px] font-bold">{t("supplierDelivery")}</h2>
      <section className="flex flex-col gap-3 rounded-[18px] border border-line bg-sheet p-4">
        {saved ? (
          <DoneCheck size={70} label={t("deliverySaved")} />
        ) : (
          <>
            <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1">
              {data.suppliers.map((s) => (
                <button key={s.id} type="button" aria-pressed={form.supplierId === s.id} onClick={() => setForm({ ...form, supplierId: s.id })} className={cn("h-9 shrink-0 rounded-full border px-3 text-[12px] font-semibold whitespace-nowrap", form.supplierId === s.id ? "border-season bg-season text-white" : "border-line-3 text-ink-2")}>
                  {s.name}
                </button>
              ))}
            </div>
            <ItemPicker
              items={form.supplierId ? data.catalog.filter((c) => data.suppliers.find((s) => s.id === form.supplierId)?.items.some((i) => i.itemId === c.id)) : data.catalog}
              value={form.itemId}
              onChange={(id) => {
                const c = data.catalog.find((x) => x.id === id);
                setForm({ ...form, itemId: id, price: c ? ((c.costMf * (c.purchaseFactor ?? 1)) / 1_000_000).toFixed(3) : "", expiry: c?.shelfLifeDays ? addDaysIso(ammanToday(), c.shelfLifeDays) : "" });
              }}
              label={t("item")}
            />
            <div className="grid grid-cols-2 gap-2">
              <NumField label={t("qtyIn", { unit: item ? pick(item as { purchaseUnitAr: string; purchaseUnitEn: string }, "purchaseUnit", locale) : "—" })} value={form.qty} onChange={(v) => setForm({ ...form, qty: v })} />
              <NumField label={t("unitPrice")} value={form.price} onChange={(v) => setForm({ ...form, price: v })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink-2">
                {t("invoice")}
                <input dir="ltr" value={form.invoice} onChange={(e) => setForm({ ...form, invoice: e.target.value })} className="h-[46px] rounded-control border border-line bg-field px-3 text-[15px] text-ink" />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink-2">
                {t("expiry")}
                <input dir="ltr" type="date" value={form.expiry} onChange={(e) => setForm({ ...form, expiry: e.target.value })} className="h-[46px] rounded-control border border-line bg-field px-2 text-[14px] text-ink" />
              </label>
            </div>
            <motion.button whileTap={{ scale: 0.97 }} type="button" disabled={busy || !form.itemId || !(Number(form.qty) > 0)} onClick={save} className="h-[50px] rounded-full bg-action text-[15px] font-bold text-white disabled:opacity-40">
              {t("confirm")}
            </motion.button>
          </>
        )}
      </section>
      </>
      )}
    </div>
  );
}

// --- waste -------------------------------------------------------------------------------------

function WasteTab({ data }: { data: Data }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useStockCall();
  const [itemId, setItemId] = useState<number | null>(null);
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState<"expired" | "damaged" | "spilled" | "other">("expired");
  const [loc, setLoc] = useState<number | null>(null);
  const [done, setDone] = useState(false);
  const item = data.catalog.find((c) => c.id === itemId);
  const save = async () => {
    if (!item) return;
    const out = await call("/api/inventory/waste", { itemId, qty: Number(qty) * bigFactor(item.baseUnit), reason, locationId: loc });
    if (out) {
      setDone(true);
      setTimeout(() => {
        setDone(false);
        setItemId(null);
        setQty("");
      }, 1500);
    }
  };
  return (
    <div className="flex flex-col gap-4 p-4 md:px-8">
      <h1 className="text-[22px] font-bold">{t("wasteHint")}</h1>
      <section className="flex flex-col gap-3 rounded-[18px] border border-line bg-sheet p-4">
        {done ? (
          <DoneCheck size={70} label={t("wasteDone")} />
        ) : (
          <>
            <ItemPicker items={data.catalog} value={itemId} onChange={setItemId} label={t("item")} />
            <NumField label={t("qty")} value={qty} onChange={setQty} suffix={item ? (item.baseUnit === "pcs" ? t("u_pcs") : item.baseUnit === "g" ? t("u_kg") : t("u_l")) : undefined} />
            <div className="flex flex-wrap gap-2">
              {(["expired", "damaged", "spilled", "other"] as const).map((r) => (
                <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)} className={cn("h-10 rounded-full border px-3.5 text-[13px] font-semibold", reason === r ? "border-danger bg-danger-soft text-danger-ink" : "border-line-3 text-ink-2")}>
                  {t(`wr_${r}`)}
                </button>
              ))}
            </div>
            <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1">
              {data.locations.map((l) => (
                <button key={l.id} type="button" aria-pressed={loc === l.id} onClick={() => setLoc(loc === l.id ? null : l.id)} className={cn("h-9 shrink-0 rounded-full border px-3 text-[12px] font-semibold whitespace-nowrap", loc === l.id ? "border-season bg-season text-white" : "border-line-3 text-ink-2")}>
                  {pick(l, "name", locale)}
                </button>
              ))}
            </div>
            <motion.button whileTap={{ scale: 0.97 }} type="button" disabled={busy || !itemId || !(Number(qty) > 0)} onClick={save} className="h-[52px] rounded-full bg-danger text-[15px] font-bold text-white disabled:opacity-40">
              {t("logWaste")}
            </motion.button>
          </>
        )}
      </section>
    </div>
  );
}

// --- temperatures ------------------------------------------------------------------------------

function TempTab({ data }: { data: Data }) {
  const t = useT(invDict);
  const { call, busy } = useStockCall();
  return (
    <div className="flex flex-col gap-4 p-4 md:px-8">
      <div>
        <h1 className="text-[22px] font-bold">{t("tempTitle")}</h1>
        <p className="text-[12px] text-ink-3">{t("tempHint")}</p>
      </div>
      <TempLogger fridges={data.fridges} busy={busy} save={(locationId, temp) => call<{ outOfRange: boolean }>("/api/inventory/temps", { locationId, temp })} />
    </div>
  );
}

// --- production (kitchen) ----------------------------------------------------------------------

function ProduceTab({ canManage, data }: { canManage: boolean; data: Data }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useStockCall();
  const items = useMemo(() => data.catalog.filter((c) => c.category === "bakery" || c.isPrepared), [data.catalog]);
  const [itemId, setItemId] = useState<number | null>(null);
  const [qty, setQty] = useState("");
  const [expiry, setExpiry] = useState("");
  const [done, setDone] = useState(false);
  const [noRecipeOk, setNoRecipeOk] = useState(false);
  const item = data.catalog.find((c) => c.id === itemId);
  const prep = data.preps.find((p) => p.outputItemId === itemId);
  if (!canManage) return <p className="m-4 rounded-tile border border-line bg-sheet p-6 text-center text-ink-3">{t("noAccess")}</p>;
  const base = item ? Number(qty) * bigFactor(item.baseUnit) : 0;
  const save = async () => {
    const out = await call("/api/inventory/production", { itemId, qty: base, expiresOn: expiry || null, ...(prep ? {} : { withoutRecipe: true }) });
    if (out) {
      setDone(true);
      setTimeout(() => {
        setDone(false);
        setItemId(null);
        setQty("");
        setNoRecipeOk(false);
      }, 1500);
    }
  };
  return (
    <div className="flex flex-col gap-4 p-4 md:px-8">
      <div>
        <h1 className="text-[22px] font-bold">{t("produceTitle")}</h1>
        <p className="text-[12px] text-ink-3">{t("produceHint")}</p>
      </div>
      <section className="flex flex-col gap-3 rounded-[18px] border border-line bg-sheet p-4">
        {done ? (
          <DoneCheck size={70} label={t("produced")} />
        ) : (
          <>
            <ItemPicker
              items={items}
              value={itemId}
              onChange={(id) => {
                setItemId(id);
                setNoRecipeOk(false);
                const c = data.catalog.find((x) => x.id === id);
                setExpiry(c?.shelfLifeDays ? addDaysIso(ammanToday(), c.shelfLifeDays) : "");
              }}
              label={t("item")}
            />
            <div className="grid grid-cols-2 gap-2">
              <NumField label={t("qty")} value={qty} onChange={setQty} suffix={item ? (item.baseUnit === "pcs" ? t("u_pcs") : item.baseUnit === "g" ? t("u_kg") : t("u_l")) : undefined} />
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink-2">
                {t("expiry")}
                <input dir="ltr" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} className="h-[46px] rounded-control border border-line bg-field px-2 text-[14px] text-ink" />
              </label>
            </div>
            {item && <ProductionCheck prep={prep ?? null} base={base} onHand={data.onHand} confirmed={noRecipeOk} onConfirm={setNoRecipeOk} />}
            <motion.button whileTap={{ scale: 0.97 }} type="button" disabled={busy || !itemId || !(base > 0) || (!prep && !noRecipeOk)} onClick={save} className={cn("h-[52px] rounded-full text-[15px] font-bold text-white disabled:opacity-40", prep || !itemId ? "bg-action" : "bg-season")} data-action="produce">
              {prep || !itemId ? t("confirm") : t("produceWithoutRecipe")}
            </motion.button>
          </>
        )}
      </section>
      {data.runs.length > 0 && (
        <section className="overflow-hidden rounded-[18px] border border-line bg-sheet">
          <p className="border-b border-line px-4 py-3 text-[14px] font-bold">{t("todaysRuns")}</p>
          {data.runs.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5 text-[13px]">
              <span className="min-w-0 truncate">
                {pick(r, "name", locale)}
                {r.withoutRecipe && <span className="ms-2 rounded-full bg-warning-soft px-2 py-0.5 text-[10px] font-semibold text-warning">{t("withoutRecipeChip")}</span>}
              </span>
              <bdi className="font-bold">{fmtQty(r.qty, r.baseUnit, t)}</bdi>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
