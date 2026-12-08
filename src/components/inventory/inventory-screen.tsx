"use client";

import { usePortal } from "@/components/portal/portal-context";
import { ArrowLeftRight, ChevronDown, Minus, Pencil, Plus, QrCode, RefreshCw, Search, Truck, X } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Select, Switch, useAdminApi } from "@/components/admin/ui";
import { Button, Dialog, Input, useToast } from "@/components/ui";
import { errorsDict } from "@/i18n/dictionaries/errors";
import { latinDigits } from "@/lib/money";
import { invDict } from "@/i18n/dictionaries/inventory";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { clock, fmtQty, money3, timeAgo, unitCostLabel, weekday, type Unit } from "./format";
import { ReceiptDialog } from "./receipt-confirm";
import { LocationsPanel, type ItemDefault, type LocationAdmin } from "./locations-panel";
import { KpiCard, LevelBar, SiteChips, StatusChip, useLiveRefresh, type CatalogItem, type Level, type SiteOption } from "./shared";
import { ReceiveModal, TransferModal, WasteModal, type LocationRow, type SupplierRow } from "./stock-modals";

type Item = {
  itemId: number;
  nameAr: string;
  nameEn: string;
  category: string;
  baseUnit: Unit;
  purchaseUnitAr: string;
  purchaseUnitEn: string;
  purchaseFactor: number;
  costMf: number;
  isPrepared: boolean;
  track: boolean;
  onHand: number;
  par: number;
  avgDaily: number;
  daysCover: number | null;
  level: Level;
  valueFils: number;
  locations: { id: number; nameAr: string; nameEn: string }[];
};
type MoveGroup = {
  key: string;
  type: string;
  at: string;
  branchAr: string;
  branchEn: string;
  staff: string | null;
  refType: string | null;
  refId: string | null;
  titleAr: string | null;
  titleEn: string | null;
  orderNumber: number | null;
  reason: string | null;
  note: string | null;
  lines: { itemId: number; nameAr: string; nameEn: string; baseUnit: Unit; qty: number; locationAr: string | null; locationEn: string | null }[];
  valueFils: number;
};
type Data = {
  items: Item[];
  kpis: { valueFils: number; low: number; out: number; hiddenProducts: number; wasteTodayFils: number; salesTodayFils: number; inTransit: number };
  alerts: { hiddenProducts: { productId: number; nameAr: string; nameEn: string; branchAr: string; branchEn: string }[] };
  catalog: CatalogItem[];
  suppliers: (SupplierRow & { phone: string | null })[];
  moves: MoveGroup[];
  stockItemsAll: (CatalogItem & { purchaseUnitAr: string; purchaseUnitEn: string; purchaseFactor: number; shelfLifeDays: number | null; isPrepared: boolean; track: boolean; active: boolean })[];
  locations: LocationRow[];
  siteRows: { itemId: number; branchId: number; par: number; defaultLocationId: number | null }[];
  siteLocations: LocationAdmin[];
  defaults: ItemDefault[];
  transfers: TransferRow[];
};
type TransferRow = {
  id: number;
  status: "sent" | "received" | "cancelled";
  sentAt: string;
  receivedAt: string | null;
  note: string | null;
  fromBranchId: number;
  toBranchId: number;
  from: { nameAr: string; nameEn: string; kind: "store" | "kitchen" };
  to: { nameAr: string; nameEn: string; kind: "store" | "kitchen" };
  sender: { name: string } | null;
  receiver: { name: string } | null;
  confirmedAt: string | null;
  confirmer: { name: string } | null;
  driverName: string | null;
  driverPlate: string | null;
  driverPhone: string | null;
  lines: { id: number; itemId: number; qtySent: number; qtyReceived: number | null; item: { nameAr: string; nameEn: string; baseUnit: Unit } }[];
};
type Tab = "items" | "moves" | "transfers" | "locations" | "setup";

type Modal = { kind: "receive" | "transfer" | "waste"; item?: number | null } | null;

/** locked: a branch manager's view, fixed on their site and without the shared items setup. */
export function InventoryScreen({ sites, siteId, tab, moveType, moveDay = null, openItem, data, locked = false }: { sites: (SiteOption & { autoHide: boolean })[]; siteId: number | null; tab: Tab; moveType: string; /** YYYY-MM-DD: movements of that day only */ moveDay?: string | null; openItem: number | null; data: Data; locked?: boolean }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { base, stream: streamUrl, portal } = usePortal();
  // The owner follows the stock; the branches and the bakery move it.
  const monitorOnly = portal === "admin";
  const stream = useLiveRefresh(streamUrl);
  const [drawer, setDrawer] = useState<number | null>(openItem);
  const [modal, setModal] = useState<Modal>(null);
  const [q, setQ] = useState("");
  const [attention, setAttention] = useState(false);
  const site = sites.find((s) => s.id === siteId) ?? null;

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    return data.items
      .filter((r) => r.track)
      .filter((r) => !attention || r.level !== "ok")
      .filter((r) => !s || r.nameAr.includes(q.trim()) || r.nameEn.toLowerCase().includes(s))
      .sort((a, b) => (a.level === b.level ? 0 : a.level === "out" ? -1 : b.level === "out" ? 1 : a.level === "low" ? -1 : b.level === "low" ? 1 : 0));
  }, [data.items, q, attention]);

  const wastePct = data.kpis.salesTodayFils > 0 ? `${((data.kpis.wasteTodayFils / data.kpis.salesTodayFils) * 100).toFixed(1)}%` : "0%";
  const tabs = [
    { key: "items", label: t("tabItems") },
    { key: "moves", label: t("tabMoves") },
    { key: "transfers", label: t("tabTransfers") },
    { key: "locations", label: t("tabLocations") },
    { key: "setup", label: t("tabSetup") },
  ].filter((x) => !locked || x.key !== "setup") as { key: string; label: string; badge?: number }[];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[26px] leading-tight font-bold md:text-[28px]">{t("invTitle")}</h1>
          <p className="mt-0.5 flex items-center gap-1.5 text-[12px] text-ink-3">
            <span className={cn("size-2 rounded-full", stream === "open" ? "animate-pulse bg-[#3ddc84]" : "bg-warning")} aria-hidden />
            {t("updatedLive")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {monitorOnly ? (
            <span className="flex h-10 items-center rounded-full bg-control px-4 text-[13px] font-semibold text-ink-2" data-monitor-only>
              {t("ownerMonitorOnly")}
            </span>
          ) : (
            <>
              <motion.button whileTap={{ scale: 0.96 }} type="button" onClick={() => setModal({ kind: "receive" })} className="h-10 rounded-full bg-action px-4 text-[13px] font-bold text-white hover:bg-action-hover">
                {t("receiveGoods")}
              </motion.button>
              <motion.button whileTap={{ scale: 0.96 }} type="button" onClick={() => setModal({ kind: "transfer" })} className="h-10 rounded-full border border-line-strong bg-field-2 px-4 text-[13px] font-semibold">
                {t("transferBetween")}
              </motion.button>
              <motion.button whileTap={{ scale: 0.96 }} type="button" onClick={() => setModal({ kind: "waste" })} className="h-10 rounded-full border border-line-strong bg-field-2 px-4 text-[13px] font-semibold">
                {t("logWaste")}
              </motion.button>
            </>
          )}
          <Link href={`${base}/counts`} className="flex h-10 items-center rounded-full border border-line-strong bg-field-2 px-4 text-[13px] font-semibold">
            {t("count")}
          </Link>
          <RecheckButton siteId={siteId} />
        </div>
      </div>

      {!locked && <SiteChips sites={sites} value={siteId} allowAll />}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard index={0} label={t("kpiValue")} value={money3(data.kpis.valueFils, locale).replace(/\.\d{3}/, "")} sub={t("kpiValueSub")} />
        <KpiCard index={1} label={t("kpiLow")} value={data.kpis.low} sub={t("kpiLowSub")} tone="warning" />
        <KpiCard index={2} label={t("kpiOut")} value={data.kpis.out} sub={t("kpiOutSub", { n: data.kpis.hiddenProducts })} tone="danger" />
        <KpiCard index={3} label={t("kpiWaste")} value={money3(data.kpis.wasteTodayFils, locale)} sub={t("kpiWasteSub", { pct: wastePct })} />
      </div>

      <div className="flex gap-1 overflow-x-auto border-b border-line no-scrollbar">
        {tabs.map((x) => (
          <button key={x.key} type="button" onClick={() => setParam("tab", x.key)} aria-current={tab === x.key ? "page" : undefined} className={cn("relative shrink-0 px-3.5 py-2.5 text-[14px] font-semibold", tab === x.key ? "text-ink" : "text-ink-4 hover:text-ink")}>
            {x.label}
            {!!x.badge && <span className="ms-1.5 rounded-full bg-season-soft px-1.5 text-[11px] font-bold text-season-ink" data-tab-badge={x.key}>{x.badge}</span>}
            {tab === x.key && <motion.span layoutId="inv-tab" transition={spring.thumb} className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-season" />}
          </button>
        ))}
      </div>

      {tab === "items" && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1 md:max-w-xs">
              <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-ink-4" aria-hidden />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("search")} className="h-10 w-full rounded-full border border-line bg-field ps-9 pe-4 text-[14px] text-ink focus:outline-none" />
            </div>
            <button type="button" aria-pressed={!attention} onClick={() => setAttention(false)} className={cn("h-10 rounded-full border px-3.5 text-[13px] font-semibold", !attention ? "border-ink bg-invert text-invert-ink" : "border-line-3 text-ink-2")}>
              {t("filterAll")}
            </button>
            <button type="button" aria-pressed={attention} onClick={() => setAttention(true)} className={cn("h-10 rounded-full border px-3.5 text-[13px] font-semibold", attention ? "border-ink bg-invert text-invert-ink" : "border-line-3 text-ink-2")}>
              {t("filterAttention")} ({data.kpis.low + data.kpis.out})
            </button>
          </div>
          <div className="overflow-hidden rounded-tile border border-line bg-sheet">
            <div className="hidden grid-cols-[2fr_1.1fr_2fr_1fr_1fr] gap-3 border-b border-line px-4 py-3 text-[12px] text-ink-4 md:grid">
              <span>{t("colItem")}</span>
              <span>{t("colOnHand")}</span>
              <span>{t("colLevel")}</span>
              <span>{t("colCover")}</span>
              <span>{t("colStatus")}</span>
            </div>
            {items.length === 0 && <p className="px-4 py-10 text-center text-ink-3">{t("noItems")}</p>}
            {items.slice(0, 200).map((r, idx) => (
              <motion.button
                key={r.itemId}
                type="button"
                onClick={() => setDrawer(r.itemId)}
                initial={{ opacity: 0, x: locale === "ar" ? 18 : -18 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ type: "spring", stiffness: 320, damping: 30, delay: Math.min(idx, 14) * 0.05 }}
                className="grid w-full grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 border-b border-line px-4 py-3 text-start transition-colors hover:bg-surface md:grid-cols-[2fr_1.1fr_2fr_1fr_1fr]"
              >
                <span className="min-w-0">
                  <span className="block truncate text-[14px] font-semibold">{pick(r, "name", locale)}</span>
                  <span className="block truncate text-[11px] text-ink-4">{r.locations.map((l) => pick(l, "name", locale)).join(" · ") || t(`cat_${r.category}` as "cat_other")}</span>
                </span>
                <span className={cn("text-[14px] font-bold", r.onHand < 0 && "text-danger-ink")}>
                  <bdi>{fmtQty(r.onHand, r.baseUnit, t)}</bdi>
                </span>
                <span className="col-span-2 flex items-center gap-2 md:col-span-1">
                  <LevelBar ratio={r.par ? r.onHand / (r.par * 2) : 1} level={r.level} />
                  <span className="min-w-[64px] text-[11px] text-ink-4">
                    <bdi>{t("par", { par: fmtQty(r.par, r.baseUnit, t) })}</bdi>
                  </span>
                </span>
                <span className="text-[13px] text-ink-2">{r.onHand <= 0 ? "—" : r.daysCover === null ? "—" : r.daysCover < 1 ? t("lessThanDay") : r.daysCover < 2 ? t("day1") : t("days", { n: Math.round(r.daysCover) })}</span>
                <StatusChip level={r.level} negative={r.onHand < -0.005} />
              </motion.button>
            ))}
          </div>
        </>
      )}

      {tab === "moves" && <MovesList moves={data.moves} type={moveType} onType={(v) => setParam("type", v)} day={moveDay} onDay={(v) => setParam("day", v)} all={siteId === null} />}
      {tab === "transfers" && <TransfersList rows={data.transfers} siteId={siteId} focus={Number(params.get("receive")) || null} />}
      {tab === "locations" && (site ? <LocationsPanel key={site.id} site={site} locations={data.siteLocations} defaults={data.defaults} /> : <p className="rounded-tile border border-line bg-sheet px-4 py-10 text-center text-ink-3">{t("pickSiteForLocations")}</p>)}
      {tab === "setup" && <SetupTab site={site} data={data} />}

      <AnimatePresence>
        {drawer !== null && (
          <ItemDrawer
            key={drawer}
            itemId={drawer}
            siteId={siteId}
            siteName={site ? pick(site, "name", locale) : t("allBranches")}
            hidden={data.alerts.hiddenProducts}
            onClose={() => setDrawer(null)}
            onOrder={
              monitorOnly
                ? undefined
                : (id) => {
                    setDrawer(null);
                    setModal({ kind: "receive", item: id });
                  }
            }
          />
        )}
      </AnimatePresence>

      {modal?.kind === "receive" && <ReceiveModal open onClose={() => setModal(null)} siteId={siteId} sites={sites} catalog={data.catalog} suppliers={data.suppliers} locations={data.locations} presetItem={modal.item} />}
      {modal?.kind === "transfer" && <TransferModal open onClose={() => setModal(null)} siteId={siteId} sites={sites} catalog={data.catalog} presetItem={modal.item} />}
      {modal?.kind === "waste" && <WasteModal open onClose={() => setModal(null)} siteId={siteId} sites={sites} catalog={data.catalog} locations={data.locations} />}
    </div>
  );
}

// --- re-check missed deductions ----------------------------------------------------------------

/** Runs the reconcile job now (accepted order items that missed their sale deduction) and says how many it fixed. */
function RecheckButton({ siteId }: { siteId: number | null }) {
  const t = useT(invDict);
  const toast = useToast();
  const { call, busy } = useAdminApi();
  const run = async () => {
    const out = await call<{ fixed: number; skipped: boolean }>("/api/inventory/reconcile", { body: { branchId: siteId } });
    if (!out) return;
    if (out.skipped) toast.error(t("recheckBusy"));
    else toast.success(out.fixed > 0 ? t("recheckFixed", { n: out.fixed }) : t("recheckNone"));
  };
  return (
    <motion.button whileTap={{ scale: 0.96 }} type="button" onClick={run} disabled={busy} className="flex h-10 items-center gap-2 rounded-full border border-line-strong bg-field-2 px-4 text-[13px] font-semibold disabled:opacity-60" data-action="recheck">
      <motion.span animate={busy ? { rotate: 360 } : { rotate: 0 }} transition={busy ? { repeat: Infinity, duration: 0.9, ease: "linear" } : { duration: 0 }} className="flex" aria-hidden>
        <RefreshCw className="size-4" />
      </motion.span>
      {t("recheck")}
    </motion.button>
  );
}

// --- transfers ---------------------------------------------------------------------------------

function TransfersList({ rows, siteId, focus = null }: { rows: TransferRow[]; siteId: number | null; /** a shipment whose slip QR was scanned */ focus?: number | null }) {
  const monitorOnly = usePortal().portal === "admin";
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useAdminApi();
  const [dialog, setDialog] = useState<{ x: TransferRow; mode: "receive" | "confirm" } | null>(null);
  // A scanned slip: bring its shipment into view.
  useEffect(() => {
    if (focus) document.querySelector(`[data-transfer-row="${focus}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focus]);
  if (!rows.length) return <p className="rounded-tile border border-line bg-sheet px-4 py-10 text-center text-ink-3">{t("transfersEmpty")}</p>;
  return (
    <div className="overflow-hidden rounded-tile border border-line bg-sheet">
      {rows.map((x, i) => {
        const short = x.lines.filter((l) => l.qtyReceived != null && l.qtyReceived < l.qtySent);
        const over = x.lines.filter((l) => l.qtyReceived != null && l.qtyReceived > l.qtySent);
        const who = [x.sender ? t("transferSentBy", { name: x.sender.name }) : null, x.receiver ? t("transferReceivedBy", { name: x.receiver.name }) : null, x.confirmer && x.status === "received" ? t("tcConfirmedBy", { name: x.confirmer.name }) : null, x.driverName ? t("driverLine", { name: x.driverName, plate: `⁦${x.driverPlate ?? "—"}⁩`, phone: `⁦${x.driverPhone ?? "—"}⁩` }) : null, x.note].filter(Boolean).join(" · ");
        const waiting = x.status === "received" && !x.confirmedAt;
        return (
          <motion.div key={x.id} initial={{ opacity: 0, x: locale === "ar" ? 18 : -18 }} animate={{ opacity: 1, x: 0 }} transition={{ type: "spring", stiffness: 320, damping: 30, delay: Math.min(i, 12) * 0.04 }} className={cn("flex flex-wrap items-center gap-3 border-b border-line px-4 py-3", x.id === focus && "bg-season-soft/60 ring-2 ring-season/40 ring-inset")} data-transfer-row={x.id}>
            <span className={cn("flex size-[34px] shrink-0 items-center justify-center rounded-[10px] text-white", x.status === "sent" ? "bg-info" : x.status === "received" ? "bg-action" : "bg-ink-4")} aria-hidden>
              <Truck className="size-4 rtl:-scale-x-100" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-semibold">
                {pick(x.from, "name", locale)} <span className="text-ink-4">{locale === "ar" ? "←" : "→"}</span> {pick(x.to, "name", locale)}
              </span>
              <span className="block truncate text-[12px] text-ink-4">
                <bdi>
                  {x.lines
                    .slice(0, 3)
                    .map((l) => `${fmtQty(l.qtySent, l.item.baseUnit, t)} ${pick(l.item, "name", locale)}`)
                    .join(" · ")}
                  {x.lines.length > 3 ? ` +${x.lines.length - 3}` : ""}
                </bdi>
              </span>
              {(who || short.length > 0 || over.length > 0) && (
                <span className="block truncate text-[11px] text-ink-4">
                  {who}
                  {short.length > 0 && <span className="text-warning"> · {short.map((l) => `${pick(l.item, "name", locale)}: ${t("shortage", { qty: fmtQty(l.qtySent - (l.qtyReceived ?? 0), l.item.baseUnit, t) })}`).join(" · ")}</span>}
                  {over.length > 0 && <span className="text-info-ink"> · {over.map((l) => `${pick(l.item, "name", locale)}: ${t("overage", { qty: fmtQty((l.qtyReceived ?? 0) - l.qtySent, l.item.baseUnit, t) })}`).join(" · ")}</span>}
                </span>
              )}
            </span>
            <span className={cn("relative shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold", x.status === "sent" ? "bg-info-soft text-info-ink" : x.status === "received" ? "bg-action-soft text-success-ink" : "bg-control text-ink-3")}>
              {x.status === "sent" && <span className="inv-pulse absolute inset-0 rounded-full bg-info/25" aria-hidden />}
              <span className="relative">{x.status === "sent" ? t("inTransit") : x.status === "received" ? t("received") : t("cancelled")}</span>
            </span>
            {waiting && (
              <span className="shrink-0 rounded-full bg-season-soft px-2.5 py-1 text-[12px] font-semibold text-season-ink" data-receipt-waiting={x.id}>
                {t("tcPending")}
              </span>
            )}
            {waiting && !monitorOnly && (siteId === null || siteId === x.toBranchId) && (
              <Button size="sm" onClick={() => setDialog({ x, mode: "confirm" })} data-action="review-receipt">
                {t("tcReview")}
              </Button>
            )}
            <span className="w-20 shrink-0 text-end text-[11px] text-ink-4">{timeAgo(x.receivedAt ?? x.sentAt, t, locale)}</span>
            {x.status === "sent" && (
              <a href={`/slip/${x.id}`} target="_blank" rel="noopener" className="flex h-9 shrink-0 items-center gap-1 rounded-full border border-line-strong px-3 text-[12px] font-semibold" data-action="slip">
                <QrCode className="size-3.5" aria-hidden />
                {t("slipShort")}
              </a>
            )}
            {x.status === "sent" && !monitorOnly && (
              <span className="flex shrink-0 gap-1.5">
                {(siteId === null || siteId === x.toBranchId) && <Button size="sm" variant="secondary" disabled={busy} onClick={() => setDialog({ x, mode: "receive" })}>
                  {t("receiveNow")}
                </Button>}
                {(siteId === null || siteId === x.fromBranchId) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => call(`/api/inventory/transfers/${x.id}/cancel`, { body: {} })}>
                  {t("cancel")}
                </Button>}
              </span>
            )}
          </motion.div>
        );
      })}
      {dialog && <ReceiptDialog transfer={dialog.x} mode={dialog.mode} onClose={() => setDialog(null)} />}
    </div>
  );
}

// --- drawer ------------------------------------------------------------------------------------

type Detail = {
  item: { id: number; nameAr: string; nameEn: string; baseUnit: Unit; isPrepared: boolean; costMf: number; purchaseUnitAr: string; purchaseUnitEn: string; purchaseFactor: number };
  row: Item | null;
  locations: { nameAr: string; nameEn: string; qty: number; batches: { id: number; qty: number; expiresOn: string | null }[] }[];
  usage: { date: string; qty: number }[];
  movements: MoveGroup[];
};

function ItemDrawer({ itemId, siteId, siteName, hidden, onClose, onOrder }: { itemId: number; siteId: number | null; siteName: string; hidden: Data["alerts"]["hiddenProducts"]; onClose: () => void; onOrder?: (id: number) => void }) {
  const t = useT(invDict);
  const { locale, dir } = useLocale();
  const [d, setD] = useState<Detail | null>(null);
  const { portal, stream: portalStream } = usePortal();
  const load = useCallback(() => {
    api<Detail>(`/api/inventory/items/${itemId}?branch=${siteId ?? "all"}`, { app: portal })
      .then(setD)
      .catch(() => null);
  }, [itemId, siteId, portal]);
  useEffect(load, [load]);
  useLiveRefresh(portalStream, (e) => {
    if (e.type.startsWith("stock.") || e.type.startsWith("order.")) load();
    return false;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const max = Math.max(1, ...(d?.usage.map((u) => u.qty) ?? [1]));
  const row = d?.row;
  const unit = d?.item.baseUnit ?? "pcs";
  let hint = "";
  if (row) {
    if (row.level === "out") hint = t("hintOut");
    else if (row.level === "low") {
      const want = Math.max(1, Math.ceil((row.par * 2 - row.onHand) / (row.purchaseFactor || 1)));
      hint = t("hintLow", { daily: fmtQty(row.avgDaily, unit, t), suggest: `${want} ${pick(row, "purchaseUnit", locale)}` });
    } else hint = row.daysCover ? t("hintOk", { days: t("days", { n: Math.round(row.daysCover) }) }) : t("hintNoUse");
  }
  const hiddenFor = row?.level === "out" ? hidden : [];
  return (
    <>
      <motion.button type="button" aria-label={t("close")} onClick={onClose} className="fixed inset-0 z-40 bg-black/60" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
      <motion.aside
        role="dialog"
        aria-modal="true"
        aria-label={d ? pick(d.item, "name", locale) : ""}
        initial={{ x: dir === "rtl" ? "-105%" : "105%" }}
        animate={{ x: 0 }}
        exit={{ x: dir === "rtl" ? "-105%" : "105%" }}
        transition={{ type: "spring", stiffness: 260, damping: 32 }}
        className="fixed inset-y-0 end-0 z-50 flex w-[min(420px,100%)] flex-col gap-4 overflow-y-auto border-s border-line-2 bg-sheet p-[22px]"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[12px] text-ink-3">{siteName}</p>
            <p className="truncate text-[20px] font-bold">{d ? pick(d.item, "name", locale) : "…"}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={t("close")} className="flex size-11 items-center justify-center rounded-full border border-line-strong text-ink">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        {d && (
          <>
            <div>
              <p className="mb-2 text-[13px] font-semibold">{t("whereIs")}</p>
              <div className="flex flex-col gap-2">
                {d.locations.length === 0 && <p className="text-[13px] text-ink-3">{t("empty")}</p>}
                {d.locations.map((l, i) => (
                  <motion.div key={i} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} className="flex justify-between gap-2 rounded-card border border-line-2 bg-field-2 px-3 py-2.5 text-[13px]">
                    <span className="truncate">{pick(l, "name", locale)}</span>
                    <bdi className={cn("font-bold", l.qty < 0 && "text-danger-ink")}>{fmtQty(l.qty, unit, t)}</bdi>
                  </motion.div>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-2 text-[13px] font-semibold">{t("usage7")}</p>
              <div className="flex h-[96px] items-end gap-2 rounded-card border border-line bg-field px-3 py-2.5">
                {d.usage.map((u, i) => (
                  <span key={u.date} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                    <motion.span
                      title={fmtQty(u.qty, unit, t)}
                      className={cn("block w-full origin-bottom rounded-t-[6px] rounded-b-[2px]", i === d.usage.length - 1 ? "bg-season" : "bg-line-3")}
                      style={{ height: `${Math.max(4, (u.qty / max) * 56)}px` }}
                      initial={{ scaleY: 0 }}
                      animate={{ scaleY: 1 }}
                      transition={{ type: "spring", stiffness: 200, damping: 16, delay: i * 0.04 }}
                    />
                    <span className="text-[10px] text-ink-4">{weekday(u.date, locale)}</span>
                  </span>
                ))}
              </div>
            </div>
            {hint && <p className="rounded-card border border-action/30 bg-action-soft p-3 text-[13px] leading-7 text-ink-soft">{hint}</p>}
            {hiddenFor.length > 0 && (
              <div className="rounded-card border border-danger/30 bg-danger-surface p-3 text-[13px]">
                <p className="font-semibold text-danger-ink">{t("hiddenProducts")}</p>
                <p className="mt-1 text-ink-2">{[...new Set(hiddenFor.map((h) => pick(h, "name", locale)))].slice(0, 8).join(" · ")}</p>
              </div>
            )}
            <div>
              <p className="mb-2 text-[13px] font-semibold">{t("latestMoves")}</p>
              <div className="flex flex-col divide-y divide-line rounded-card border border-line">
                {d.movements.slice(0, 8).map((m) => {
                  const q = m.lines.find((l) => l.itemId === itemId)?.qty ?? 0;
                  return (
                    <div key={m.key} className="flex items-center justify-between gap-2 px-3 py-2 text-[12px]">
                      <span className="min-w-0 truncate">{moveTitle(m, t, locale)}</span>
                      <span className="flex shrink-0 items-center gap-2">
                        <bdi className={cn("font-bold", q < 0 ? "text-ink" : "text-success-ink")}>{(q > 0 ? "+" : "") + fmtQty(q, unit, t)}</bdi>
                        <span className="text-ink-4">{timeAgo(m.at, t, locale)}</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="flex-1" />
            {!d.item.isPrepared && onOrder && (
              <motion.button whileTap={{ scale: 0.97 }} type="button" onClick={() => onOrder(itemId)} className="h-13 shrink-0 rounded-full bg-action text-[14px] font-bold text-white">
                {t("orderFromSupplier")}
              </motion.button>
            )}
          </>
        )}
      </motion.aside>
    </>
  );
}

// --- movements ---------------------------------------------------------------------------------

const MOVE_STYLE: Record<string, { sign: string; cls: string }> = {
  sale: { sign: "−", cls: "bg-ink-4" },
  sale_reversal: { sign: "↺", cls: "bg-ink-4" },
  receive: { sign: "+", cls: "bg-action" },
  production_in: { sign: "+", cls: "bg-action" },
  transfer_in: { sign: "⇄", cls: "bg-info" },
  transfer_out: { sign: "⇄", cls: "bg-info" },
  production_out: { sign: "−", cls: "bg-ink-4" },
  waste: { sign: "!", cls: "bg-danger" },
  count_adjust: { sign: "=", cls: "bg-season" },
  move: { sign: "↔", cls: "bg-info" },
};

function moveTitle(m: MoveGroup, t: ReturnType<typeof useT<keyof (typeof invDict)["ar"]>>, locale: "ar" | "en") {
  const type = t(`mv_${m.type}` as "mv_sale");
  if (m.refType === "opening") return t("mvOpening");
  if (m.refType === "history") return `${t("mvHistory")} · ${m.refId ?? ""}`;
  if (m.type === "sale" && (m.titleAr || m.titleEn)) return `${type} · ${pick({ titleAr: m.titleAr ?? "", titleEn: m.titleEn ?? "" }, "title", locale)}`;
  if (m.type === "waste" && m.reason) return `${type} · ${t(`wr_${m.reason}` as "wr_other")}`;
  return type;
}

/** The Amman calendar day of a moment, YYYY-MM-DD. */
const ammanDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Amman", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

function MovesList({ moves, type, onType, day, onDay, all }: { moves: MoveGroup[]; type: string; onType: (v: string) => void; day: string | null; onDay: (v: string) => void; all: boolean }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const types = ["all", "sale", "receive", "transfer_in", "transfer_out", "waste", "count_adjust", "production_in"];
  const today = ammanDay(new Date().toISOString());
  const yesterday = ammanDay(new Date(Date.now() - 86_400_000).toISOString());
  const dayLabel = (d: string) =>
    d === today
      ? t("mvToday")
      : d === yesterday
        ? t("mvYesterday")
        : new Intl.DateTimeFormat(locale === "ar" ? "ar-JO-u-nu-latn" : "en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${d}T00:00:00Z`));
  // newest first, one fold per day; the newest day starts open
  const [open, setOpen] = useState<Set<string>>(() => new Set(moves[0] ? [ammanDay(moves[0].at)] : []));
  const flip = (d: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(d)) next.delete(d);
      else next.add(d);
      return next;
    });
  void day;
  void onDay;
  const days: { day: string; moves: MoveGroup[] }[] = [];
  for (const m of moves) {
    const d = ammanDay(m.at);
    const last = days[days.length - 1];
    if (last && last.day === d) last.moves.push(m);
    else days.push({ day: d, moves: [m] });
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="no-scrollbar flex gap-2 overflow-x-auto">
        {types.map((x) => (
          <button key={x} type="button" aria-pressed={type === x} onClick={() => onType(x)} className={cn("h-9 shrink-0 rounded-full border px-3 text-[12px] font-semibold", type === x ? "border-season bg-season text-white" : "border-line-3 text-ink-2")}>
            {x === "all" ? t("allMoves") : t(`mv_${x}` as "mv_sale")}
          </button>
        ))}
      </div>
      {moves.length === 0 && <p className="rounded-tile border border-line bg-sheet px-4 py-10 text-center text-ink-3">{t("movesEmpty")}</p>}
      {days.map((g) => (
      <section key={g.day} className="overflow-hidden rounded-tile border border-line bg-sheet" data-moves-group={g.day}>
      <button type="button" onClick={() => flip(g.day)} aria-expanded={open.has(g.day)} className="flex w-full items-center gap-2 px-4 py-3 text-start hover:bg-control/50" data-moves-day-toggle>
        <span className="text-[14px] font-bold">{dayLabel(g.day)}</span>
        <span className="text-[12px] text-ink-4" dir="ltr">{g.day}</span>
        <span className="ms-auto rounded-full bg-control px-2 py-0.5 text-[12px] font-semibold text-ink-2 tabular">{g.moves.length}</span>
        <ChevronDown className={cn("size-4 text-ink-3 transition-transform", open.has(g.day) && "rotate-180")} aria-hidden />
      </button>
      {open.has(g.day) && (
      <div className="border-t border-line">
        {g.moves.map((m, i) => {
          const st = MOVE_STYLE[m.type] ?? MOVE_STYLE.sale;
          const where = [...new Set(m.lines.map((l) => (locale === "ar" ? l.locationAr : l.locationEn)).filter(Boolean))].join(" · ");
          const sub = [
            all ? pick({ bAr: m.branchAr, bEn: m.branchEn }, "b", locale) : null,
            m.type === "sale" && where ? t("mvAuto", { where }) : where,
            m.orderNumber ? t("mvOrder", { n: m.orderNumber }) : null,
            m.staff ? t("staffBy", { name: m.staff }) : null,
            m.note,
          ]
            .filter(Boolean)
            .join(" · ");
          const qty = m.lines
            .slice(0, 3)
            .map((l) => `${l.qty > 0 ? "+" : ""}${fmtQty(l.qty, l.baseUnit, t)} ${pick(l, "name", locale)}`)
            .join(" · ");
          return (
            <motion.div key={m.key} initial={{ opacity: 0, x: locale === "ar" ? 18 : -18 }} animate={{ opacity: 1, x: 0 }} transition={{ type: "spring", stiffness: 320, damping: 30, delay: Math.min(i, 12) * 0.04 }} className="flex items-center gap-3 border-b border-line px-4 py-3">
              <span className={cn("flex size-[34px] shrink-0 items-center justify-center rounded-[10px] text-[16px] font-bold text-white", st.cls)} aria-hidden>
                {m.type.startsWith("transfer") ? <ArrowLeftRight className="size-4" /> : st.sign}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-semibold">{moveTitle(m, t, locale)}</span>
                <span className="block truncate text-[12px] text-ink-4">{sub}</span>
              </span>
              <span className="hidden max-w-[40%] truncate text-[13px] font-bold md:block">
                <bdi>{qty}</bdi>
                {m.lines.length > 3 && <span className="text-ink-4"> +{m.lines.length - 3}</span>}
              </span>
              <span className="w-16 shrink-0 text-end text-[12px] text-ink-4 tabular">{clock(m.at, locale)}</span>
            </motion.div>
          );
        })}
      </div>
      )}
      </section>
      ))}
    </div>
  );
}

// --- setup: items & par ------------------------------------------------------------------------

function SetupTab({ site, data }: { site: (SiteOption & { autoHide: boolean }) | null; data: Data }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call } = useAdminApi();
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Data["stockItemsAll"][number] | "new" | null>(null);
  const siteLocs = data.locations.filter((l) => l.branchId === site?.id);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return data.stockItemsAll.filter((r) => !s || r.nameAr.includes(q.trim()) || r.nameEn.toLowerCase().includes(s));
  }, [data.stockItemsAll, q]);
  const siteRow = (itemId: number) => data.siteRows.find((r) => r.itemId === itemId);
  const savePar = (itemId: number, par: number, defaultLocationId: number | null) => site && call(`/api/inventory/stock-items/${itemId}/site`, { method: "PUT", body: { branchId: site.id, par, defaultLocationId }, refresh: true });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1 md:max-w-xs">
          <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-ink-4" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("search")} className="h-10 w-full rounded-full border border-line bg-field ps-9 pe-4 text-[14px] text-ink focus:outline-none" />
        </div>
        {site && site.kind === "store" && (
          <div className="flex items-center gap-2 rounded-full border border-line px-3">
            <span className="text-[13px] text-ink-2">{t("autoHide")}</span>
            <Switch size="sm" checked={site.autoHide} label={t("autoHide")} onChange={(v) => call(`/api/inventory/sites/${site.id}`, { method: "PATCH", body: { autoHide: v }, success: t("saved") })} />
          </div>
        )}
        <Button className="ms-auto" onClick={() => setEditing("new")}>
          {t("newItem")}
        </Button>
      </div>
      <p className="text-[12px] text-ink-4">{site ? t("setupHint") : t("pickSiteFirst")}</p>
      <div className="overflow-hidden rounded-tile border border-line bg-sheet">
        {rows.slice(0, 250).map((r) => {
          const sr = siteRow(r.id);
          return (
            <div key={r.id} className="grid grid-cols-[1fr_auto] items-center gap-3 border-b border-line px-4 py-2.5 md:grid-cols-[2fr_1fr_1.3fr_1.3fr_auto]">
              <span className="min-w-0">
                <span className={cn("block truncate text-[14px] font-semibold", !r.active && "text-ink-4 line-through")}>{pick(r, "name", locale)}</span>
                <span className="block truncate text-[11px] text-ink-4">
                  {t(`cat_${r.category}` as "cat_other")} · {pick(r, "purchaseUnit", locale)} · {r.track ? "" : `${t("tracked")}: ✕`}
                </span>
              </span>
              <bdi className="hidden text-[12px] text-ink-3 md:block">{unitCostLabel(r.costMf, r.baseUnit, t, locale)}</bdi>
              {site ? (
                <ParInput key={`${r.id}-${sr?.par ?? 0}`} unit={r.baseUnit} value={sr?.par ?? 0} onSave={(par) => savePar(r.id, par, sr?.defaultLocationId ?? null)} />
              ) : (
                <span className="hidden md:block" />
              )}
              {site ? (
                <select aria-label={t("defaultLocation")} value={sr?.defaultLocationId ?? ""} onChange={(e) => savePar(r.id, sr?.par ?? 0, Number(e.target.value) || null)} className="hidden h-10 rounded-control border border-line bg-field px-2 text-[13px] text-ink md:block">
                  <option value="">{t("defaultLocation")}</option>
                  {siteLocs.map((l) => (
                    <option key={l.id} value={l.id}>
                      {pick(l, "name", locale)}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="hidden md:block" />
              )}
              <button type="button" onClick={() => setEditing(r)} aria-label={t("editItem")} className="flex size-10 items-center justify-center rounded-full text-ink-3 hover:bg-control hover:text-ink">
                <Pencil className="size-4" aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
      {editing && <ItemDialog item={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function ParInput({ value, unit, onSave }: { value: number; unit: Unit; onSave: (v: number) => void }) {
  const t = useT(invDict);
  const factor = unit === "pcs" ? 1 : 1000;
  const shown = String(Math.round((value / factor) * 1000) / 1000);
  const [v, setV] = useState(shown);
  const commit = (next: number) => {
    const n = Math.max(0, Math.round(next * 1000) / 1000);
    setV(String(n));
    if (n * factor !== value) onSave(n * factor);
  };
  const step = unit === "pcs" ? 1 : 0.5;
  return (
    <span className="flex items-center gap-1.5">
      <button type="button" aria-label="−" onClick={() => commit(Number(v) - step)} className="flex size-8 items-center justify-center rounded-[8px] border border-line-strong bg-field-2">
        <Minus className="size-3.5" aria-hidden />
      </button>
      <input dir="ltr" inputMode="decimal" aria-label={t("parLevel")} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== shown && commit(Number(latinDigits(v).replace(",", ".")) || 0)} className="tabular h-9 w-16 rounded-[8px] border border-line bg-field text-center text-[13px] text-ink" />
      <button type="button" aria-label="+" onClick={() => commit(Number(v) + step)} className="flex size-8 items-center justify-center rounded-[8px] border border-line-strong bg-field-2">
        <Plus className="size-3.5" aria-hidden />
      </button>
      <span className="text-[11px] text-ink-4">{unit === "pcs" ? t("u_pcs") : unit === "g" ? t("u_kg") : t("u_l")}</span>
    </span>
  );
}

function ItemDialog({ item, onClose }: { item: Data["stockItemsAll"][number] | null; onClose: () => void }) {
  const t = useT(invDict);
  const te = useT(errorsDict);
  const toast = useToast();
  const { call, busy } = useAdminApi();
  const [f, setF] = useState({
    nameAr: item?.nameAr ?? "",
    nameEn: item?.nameEn ?? "",
    category: item?.category ?? "other",
    baseUnit: (item?.baseUnit ?? "g") as Unit,
    purchaseUnitAr: item?.purchaseUnitAr ?? "كغ",
    purchaseUnitEn: item?.purchaseUnitEn ?? "kg",
    purchaseFactor: String(item?.purchaseFactor ?? 1000),
    cost: item ? String(item.baseUnit === "pcs" ? item.costMf / 1_000_000 : item.costMf / 1000) : "0",
    shelfLifeDays: item?.shelfLifeDays ? String(item.shelfLifeDays) : "",
    isPrepared: item?.isPrepared ?? false,
    track: item?.track ?? true,
    active: item?.active ?? true,
  });
  const unitWord = f.baseUnit === "pcs" ? t("u_pcs") : f.baseUnit === "g" ? t("u_kg") : t("u_l");
  const save = async () => {
    const cost = Number(latinDigits(f.cost).replace(",", "."));
    if (!Number.isFinite(cost) || cost < 0) return toast.error(te("invalid_price"));
    const body = {
      nameAr: f.nameAr,
      nameEn: f.nameEn,
      category: f.category,
      baseUnit: f.baseUnit,
      purchaseUnitAr: f.purchaseUnitAr,
      purchaseUnitEn: f.purchaseUnitEn,
      purchaseFactor: Number(latinDigits(f.purchaseFactor).replace(",", ".")) || 1,
      // cost typed per kg / L (fils*1000 per kg = mf per g) or per piece (JD -> mf)
      costMf: Math.round(f.baseUnit === "pcs" ? cost * 1_000_000 : cost * 1000),
      shelfLifeDays: f.shelfLifeDays ? Number(f.shelfLifeDays) : null,
      isPrepared: f.isPrepared,
      track: f.track,
      active: f.active,
    };
    const ok = await call(item ? `/api/inventory/stock-items/${item.id}` : "/api/inventory/stock-items", { method: item ? "PATCH" : "POST", body, success: t("saved") });
    if (ok) onClose();
  };
  const cats = ["coffee", "dairy", "syrup", "tea", "chocolate", "produce", "cheese", "meat", "bakery", "dry", "drinks", "packaging", "other"] as const;
  return (
    <Dialog
      open
      onClose={onClose}
      title={item ? t("editItem") : t("newItem").replace("+ ", "")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} className="flex-1">
            {t("cancel")}
          </Button>
          <Button onClick={save} loading={busy} disabled={!f.nameAr || !f.nameEn} className="flex-1">
            {t("save")}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Input label={t("nameAr")} value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} />
        <Input label={t("nameEn")} value={f.nameEn} onChange={(e) => setF({ ...f, nameEn: e.target.value })} dir="ltr" />
        <Select label={t("category")} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
          {cats.map((c) => (
            <option key={c} value={c}>
              {t(`cat_${c}`)}
            </option>
          ))}
        </Select>
        <Select label={t("baseUnit")} value={f.baseUnit} onChange={(e) => setF({ ...f, baseUnit: e.target.value as Unit })}>
          <option value="g">{t("u_g")}</option>
          <option value="ml">{t("u_ml")}</option>
          <option value="pcs">{t("u_pcs")}</option>
        </Select>
        <Input label={t("purchaseUnit")} value={f.purchaseUnitAr} onChange={(e) => setF({ ...f, purchaseUnitAr: e.target.value })} />
        <Input label={t("purchaseUnitEn")} value={f.purchaseUnitEn} onChange={(e) => setF({ ...f, purchaseUnitEn: e.target.value })} dir="ltr" />
        <Input label={t("purchaseFactor", { unit: f.baseUnit === "pcs" ? t("u_pcs") : f.baseUnit === "g" ? t("u_g") : t("u_ml") })} value={f.purchaseFactor} onChange={(e) => setF({ ...f, purchaseFactor: e.target.value })} inputMode="decimal" dir="ltr" />
        <Input label={t("costPer", { unit: unitWord })} value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} inputMode="decimal" dir="ltr" />
        <Input label={t("shelfLife")} value={f.shelfLifeDays} onChange={(e) => setF({ ...f, shelfLifeDays: e.target.value })} inputMode="numeric" dir="ltr" />
        <div className="col-span-2 flex flex-col">
          <Check checked={f.track} onChange={(v) => setF({ ...f, track: v })} label={t("tracked")} />
          <Check checked={f.isPrepared} onChange={(v) => setF({ ...f, isPrepared: v })} label={t("prepared")} />
          <Check checked={f.active} onChange={(v) => setF({ ...f, active: v })} label={t("active")} />
        </div>
      </div>
    </Dialog>
  );
}
