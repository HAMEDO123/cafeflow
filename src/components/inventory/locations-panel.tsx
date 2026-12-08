"use client";

import { usePortal } from "@/components/portal/portal-context";
import { ChevronDown, ChevronUp, Coffee, GripVertical, Package, Pencil, Refrigerator, Search, Snowflake, Store, TriangleAlert } from "@/components/ui/icons";
import { AnimatePresence, motion, Reorder, useDragControls } from "motion/react";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Check, Switch, useAdminApi } from "@/components/admin/ui";
import { Button, Dialog, Input } from "@/components/ui";
import { invDict } from "@/i18n/dictionaries/inventory";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { fmtQty, money3, type Unit } from "./format";
import { NumField, type SiteOption } from "./shared";

export type LocType = "fridge" | "freezer" | "display" | "dry" | "bar";
export type LocationAdmin = {
  id: number;
  branchId: number;
  nameAr: string;
  nameEn: string;
  type: LocType;
  tempMin: number | null;
  tempMax: number | null;
  sort: number;
  active: boolean;
  items: number;
  batches: number;
  valueFils: number;
  defaults: number;
  expiringSoon: number;
};
export type ItemDefault = { itemId: number; nameAr: string; nameEn: string; category: string; baseUnit: Unit; par: number; defaultLocationId: number | null; onHand: number; heldAt: number[] };

const TYPES: LocType[] = ["fridge", "freezer", "display", "dry", "bar"];
const COLD: LocType[] = ["fridge", "freezer", "display"];
const RANGE_DEFAULT: Record<LocType, [number, number] | null> = { fridge: [1, 5], freezer: [-22, -16], display: [2, 5], dry: null, bar: null };
/** "2° – 5°" laid out left to right as separate boxes, so RTL text around it can't reorder the parts. */
function TempRange({ min, max }: { min: number | null; max: number | null }) {
  return (
    <span className="tabular inline-flex items-center gap-1 rounded-full bg-control px-2 py-0.5 text-[11px] font-semibold text-ink-2" style={{ direction: "ltr" }}>
      <span>{min}°</span>
      <span aria-hidden>–</span>
      <span>{max}°</span>
    </span>
  );
}

export function TypeIcon({ type, className }: { type: LocType; className?: string }) {
  const c = cn("size-[18px]", className);
  if (type === "freezer") return <Snowflake className={c} aria-hidden />;
  if (type === "display") return <Store className={c} aria-hidden />;
  if (type === "dry") return <Package className={c} aria-hidden />;
  if (type === "bar") return <Coffee className={c} aria-hidden />;
  return <Refrigerator className={c} aria-hidden />;
}

const typeTone: Record<LocType, string> = {
  fridge: "bg-info-soft text-info-ink",
  freezer: "bg-info-soft text-info-ink",
  display: "bg-season-soft text-season-ink",
  dry: "bg-control text-ink-2",
  bar: "bg-control text-ink-2",
};

/** Admin "الأماكن" tab: a site's storage locations (add, edit, reorder, turn off) and each item's default location. */
export function LocationsPanel({ site, locations, defaults }: { site: SiteOption; locations: LocationAdmin[]; defaults: ItemDefault[] }) {
  const { base } = usePortal();
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call } = useAdminApi();
  const [order, setOrder] = useState<number[]>(() => locations.map((l) => l.id));
  const [editing, setEditing] = useState<LocationAdmin | "new" | null>(null);
  const [blocked, setBlocked] = useState<LocationAdmin | null>(null);
  useEffect(() => setOrder(locations.map((l) => l.id)), [locations]);
  const byId = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);
  const rows = order.map((id) => byId.get(id)).filter((l): l is LocationAdmin => !!l);

  const saveOrder = (ids: number[]) => call("/api/inventory/locations/order", { method: "PUT", body: { branchId: site.id, ids }, success: t("orderSaved") });
  const move = (id: number, dir: -1 | 1) => {
    const i = order.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j], next[i]];
    setOrder(next);
    void saveOrder(next);
  };
  const setActive = (l: LocationAdmin, active: boolean) => {
    if (!active && l.batches > 0) {
      setBlocked(l);
      return;
    }
    void call(`/api/inventory/locations/${l.id}`, { method: "PATCH", body: { branchId: l.branchId, nameAr: l.nameAr, nameEn: l.nameEn, type: l.type, tempMin: l.tempMin, tempMax: l.tempMax, active }, success: t("locSaved") });
  };

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[18px] font-bold">{t("locationsTitle", { site: pick(site, "name", locale) })}</h2>
            <p className="text-[12px] text-ink-4">{t("locationsHint")}</p>
          </div>
          <Button onClick={() => setEditing("new")} className="rounded-full" data-action="new-location">
            {t("newLocation")}
          </Button>
        </div>
        <Reorder.Group axis="y" values={order} onReorder={setOrder} className="flex flex-col gap-2.5" as="div">
          {rows.map((l, i) => (
            <LocationRow key={l.id} l={l} index={i} last={i === rows.length - 1} onMove={move} onDrop={() => saveOrder(order)} onEdit={() => setEditing(l)} onActive={(v) => setActive(l, v)} />
          ))}
        </Reorder.Group>
      </section>

      <DefaultsSection site={site} locations={rows} defaults={defaults} />

      {editing && <LocationDialog site={site} location={editing === "new" ? null : editing} onClose={() => setEditing(null)} onBlocked={(l) => setBlocked(l)} />}
      {blocked && (
        <Dialog
          open
          onClose={() => setBlocked(null)}
          title={t("deactivateBlockedTitle")}
          footer={
            <>
              <Button variant="secondary" onClick={() => setBlocked(null)} className="flex-1">
                {t("close")}
              </Button>
              <Link href={`${base}/fridges?site=${blocked.branchId}&loc=${blocked.id}`} className="flex h-12 flex-1 items-center justify-center rounded-control bg-action px-4 text-[15px] font-semibold text-white hover:bg-action-hover">
                {t("openContents")}
              </Link>
            </>
          }
        >
          <div className="flex gap-3 rounded-card border border-warning/40 bg-warning-soft p-3.5 text-[14px] leading-7" role="alert">
            <TriangleAlert className="mt-1 size-5 shrink-0 text-warning" aria-hidden />
            <p>{t("deactivateBlocked", { name: pick(blocked, "name", locale), n: blocked.items })}</p>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function LocationRow({ l, index, last, onMove, onDrop, onEdit, onActive }: { l: LocationAdmin; index: number; last: boolean; onMove: (id: number, dir: -1 | 1) => void; onDrop: () => void; onEdit: () => void; onActive: (v: boolean) => void }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const controls = useDragControls();
  const cold = COLD.includes(l.type);
  return (
    <Reorder.Item
      value={l.id}
      as="div"
      dragListener={false}
      dragControls={controls}
      onDragEnd={onDrop}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...spring.sheet, delay: Math.min(index, 10) * 0.04 }}
      whileDrag={{ scale: 1.015, boxShadow: "0 12px 30px rgba(0,0,0,.25)" }}
      className={cn("relative flex items-center gap-2.5 rounded-[16px] border bg-sheet p-3 sm:gap-3 sm:p-3.5", l.active ? "border-line" : "border-dashed border-line-3")}
      data-location-id={l.id}
    >
      <button type="button" aria-label={t("dragToReorder")} onPointerDown={(e) => controls.start(e)} className="hidden size-9 shrink-0 cursor-grab touch-none items-center justify-center rounded-[10px] text-ink-4 hover:bg-control hover:text-ink active:cursor-grabbing sm:flex">
        <GripVertical className="size-4" aria-hidden />
      </button>
      <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-[12px]", typeTone[l.type], !l.active && "opacity-50")}>
        <TypeIcon type={l.type} />
      </span>
      <span className={cn("min-w-0 flex-1", !l.active && "opacity-60")}>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="truncate text-[15px] font-bold">{pick(l, "name", locale)}</span>
          {cold && (
            <TempRange min={l.tempMin} max={l.tempMax} />
          )}
          {!l.active && <span className="rounded-full bg-control px-2 py-0.5 text-[11px] font-semibold text-ink-3">{t("locInactive")}</span>}
        </span>
        <span className="block truncate text-[12px] text-ink-4">
          {t(`lt_${l.type}`)} · {l.items ? <bdi>{t("holds", { n: l.items, value: money3(l.valueFils, locale) })}</bdi> : t("holdsNone")}
          {l.defaults > 0 && ` · ${t("defaultsCount", { n: l.defaults })}`}
        </span>
        {l.expiringSoon > 0 && <span className="mt-0.5 block text-[11px] font-semibold text-season-ink">{t("expiringShort", { n: l.expiringSoon })}</span>}
      </span>
      <span className="flex shrink-0 flex-col">
        <button type="button" aria-label={t("moveUp")} disabled={index === 0} onClick={() => onMove(l.id, -1)} className="flex size-7 items-center justify-center rounded-[8px] text-ink-3 hover:bg-control hover:text-ink disabled:opacity-25">
          <ChevronUp className="size-4" aria-hidden />
        </button>
        <button type="button" aria-label={t("moveDown")} disabled={last} onClick={() => onMove(l.id, 1)} className="flex size-7 items-center justify-center rounded-[8px] text-ink-3 hover:bg-control hover:text-ink disabled:opacity-25">
          <ChevronDown className="size-4" aria-hidden />
        </button>
      </span>
      <Switch size="sm" checked={l.active} label={`${pick(l, "name", locale)} · ${l.active ? t("locOn") : t("locInactive")}`} onChange={onActive} />
      <button type="button" onClick={onEdit} aria-label={t("editLocation")} className="flex size-10 shrink-0 items-center justify-center rounded-full text-ink-3 hover:bg-control hover:text-ink">
        <Pencil className="size-4" aria-hidden />
      </button>
    </Reorder.Item>
  );
}

function LocationDialog({ site, location, onClose, onBlocked }: { site: SiteOption; location: LocationAdmin | null; onClose: () => void; onBlocked: (l: LocationAdmin) => void }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useAdminApi();
  const [f, setF] = useState({
    nameAr: location?.nameAr ?? "",
    nameEn: location?.nameEn ?? "",
    type: (location?.type ?? "fridge") as LocType,
    min: location?.tempMin != null ? String(location.tempMin) : "1",
    max: location?.tempMax != null ? String(location.tempMax) : "5",
    active: location?.active ?? true,
  });
  const cold = COLD.includes(f.type);
  const min = Number(f.min);
  const max = Number(f.max);
  const rangeOk = !cold || (f.min.trim() !== "" && f.max.trim() !== "" && Number.isFinite(min) && Number.isFinite(max) && min <= max);
  const pickType = (type: LocType) => {
    const d = RANGE_DEFAULT[type];
    const wasDefault = !location && RANGE_DEFAULT[f.type]?.join() === [Number(f.min), Number(f.max)].join();
    setF({ ...f, type, ...(d && (wasDefault || !COLD.includes(f.type)) ? { min: String(d[0]), max: String(d[1]) } : {}) });
  };
  const save = async () => {
    if (location && location.active && !f.active && location.batches > 0) {
      onClose();
      onBlocked(location);
      return;
    }
    const body = { branchId: site.id, nameAr: f.nameAr, nameEn: f.nameEn, type: f.type, tempMin: cold ? min : null, tempMax: cold ? max : null, active: f.active };
    const ok = await call(location ? `/api/inventory/locations/${location.id}` : "/api/inventory/locations", { method: location ? "PATCH" : "POST", body, success: t("locSaved") });
    if (ok) onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={location ? t("editLocation") : `${t("newLocation").replace("+ ", "")} · ${pick(site, "name", locale)}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} className="flex-1">
            {t("cancel")}
          </Button>
          <Button onClick={save} loading={busy} disabled={!f.nameAr.trim() || !f.nameEn.trim() || !rangeOk} className="flex-1" data-action="save-location">
            {t("save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <div className="grid grid-cols-2 gap-3">
          <Input label={t("nameAr")} value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} name="nameAr" />
          <Input label={t("nameEn")} value={f.nameEn} onChange={(e) => setF({ ...f, nameEn: e.target.value })} dir="ltr" name="nameEn" />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-ink-2">{t("locationType")}</span>
          <div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label={t("locationType")}>
            {TYPES.map((x) => (
              <motion.button
                key={x}
                type="button"
                role="radio"
                aria-checked={f.type === x}
                whileTap={{ scale: 0.95 }}
                onClick={() => pickType(x)}
                className={cn("relative flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-[12px] border px-1 text-[11px] font-semibold transition-colors", f.type === x ? "border-season text-ink" : "border-line text-ink-3 hover:border-line-hover")}
                data-type={x}
              >
                {f.type === x && <motion.span layoutId="loc-type" transition={spring.thumb} className="absolute inset-0 rounded-[11px] bg-season-soft" />}
                <TypeIcon type={x} className="relative" />
                <span className="relative leading-tight">{t(`lt_${x}`)}</span>
              </motion.button>
            ))}
          </div>
        </div>
        <AnimatePresence initial={false}>
          {cold && (
            <motion.div key="range" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={spring.sheet} className="overflow-hidden">
              <div className="grid grid-cols-2 gap-3 pt-0.5">
                <NumField label={t("tempMin")} value={f.min} onChange={(v) => setF({ ...f, min: v })} suffix="°C" />
                <NumField label={t("tempMax")} value={f.max} onChange={(v) => setF({ ...f, max: v })} suffix="°C" />
              </div>
              <p className={cn("mt-1.5 text-[12px]", rangeOk ? "text-ink-4" : "text-danger-ink")}>{rangeOk ? t("coldRangeHint") : t("tempMin") + " ≤ " + t("tempMax")}</p>
            </motion.div>
          )}
        </AnimatePresence>
        {location && <Check checked={f.active} onChange={(v) => setF({ ...f, active: v })} label={t("active")} hint={location.batches > 0 ? t("holds", { n: location.items, value: money3(location.valueFils, locale) }) : undefined} />}
      </div>
    </Dialog>
  );
}

// --- default location per item -------------------------------------------------------------------

function DefaultsSection({ site, locations, defaults }: { site: SiteOption; locations: LocationAdmin[]; defaults: ItemDefault[] }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call } = useAdminApi();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<number | "none" | "all">("all");
  const [saved, setSaved] = useState<number | null>(null);
  const active = locations.filter((l) => l.active);
  const name = (id: number) => {
    const l = locations.find((x) => x.id === id);
    return l ? pick(l, "name", locale) : "";
  };
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return defaults
      .filter((r) => filter === "all" || (filter === "none" ? !r.defaultLocationId || !active.some((l) => l.id === r.defaultLocationId) : r.defaultLocationId === filter))
      .filter((r) => !s || r.nameAr.includes(q.trim()) || r.nameEn.toLowerCase().includes(s));
  }, [defaults, q, filter, active]);
  const setDefault = async (r: ItemDefault, locationId: number | null) => {
    const ok = await call(`/api/inventory/stock-items/${r.itemId}/location`, { method: "PUT", body: { branchId: site.id, locationId } });
    if (ok) {
      setSaved(r.itemId);
      setTimeout(() => setSaved((x) => (x === r.itemId ? null : x)), 1400);
    }
  };
  const chip = (key: number | "none" | "all", label: ReactNode, count: number) => (
    <button key={String(key)} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} className={cn("relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[12px] font-semibold whitespace-nowrap", filter === key ? "border-season text-white" : "border-line-3 text-ink-2")}>
      {filter === key && <motion.span layoutId="defaults-filter" transition={spring.thumb} className="absolute inset-0 rounded-full bg-season" />}
      <span className="relative">{label}</span>
      <span className={cn("relative tabular text-[11px]", filter === key ? "text-white/80" : "text-ink-4")}>{count}</span>
    </button>
  );
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-[18px] font-bold">{t("defaultsTitle")}</h2>
        <p className="text-[12px] text-ink-4">{t("defaultsHint")}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1 md:max-w-xs">
          <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-ink-4" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("search")} className="h-10 w-full rounded-full border border-line bg-field ps-9 pe-4 text-[14px] text-ink focus:outline-none" />
        </div>
      </div>
      <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 py-0.5">
        {chip("all", t("filterAll"), defaults.length)}
        {active.map((l) => chip(l.id, pick(l, "name", locale), defaults.filter((r) => r.defaultLocationId === l.id).length))}
        {chip("none", t("noLocation"), defaults.filter((r) => !r.defaultLocationId || !active.some((l) => l.id === r.defaultLocationId)).length)}
      </div>
      <div className="overflow-hidden rounded-tile border border-line bg-sheet">
        {rows.length === 0 && <p className="px-4 py-8 text-center text-ink-3">{t("nothingHere")}</p>}
        {rows.slice(0, 300).map((r) => (
          <div key={r.itemId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2.5 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(180px,1.2fr)]" data-default-item={r.itemId}>
            <span className="min-w-0">
              <span className="block truncate text-[14px] font-semibold">{pick(r, "name", locale)}</span>
              <span className="block truncate text-[11px] text-ink-4">
                {t(`cat_${r.category}` as "cat_other")}
                {r.heldAt.length > 0 && ` · ${t("heldAt", { where: r.heldAt.map(name).filter(Boolean).join("، ") })}`}
              </span>
            </span>
            <bdi className={cn("hidden text-[13px] font-semibold md:block", r.onHand < 0 && "text-danger-ink")}>{fmtQty(r.onHand, r.baseUnit, t)}</bdi>
            <span className="col-span-2 flex items-center gap-2 md:col-span-1">
              <select
                aria-label={`${t("defaultLocation")} · ${pick(r, "name", locale)}`}
                value={r.defaultLocationId && active.some((l) => l.id === r.defaultLocationId) ? r.defaultLocationId : ""}
                onChange={(e) => setDefault(r, Number(e.target.value) || null)}
                className="h-10 min-w-0 flex-1 rounded-control border border-line bg-field px-2 text-[13px] text-ink"
              >
                <option value="">{t("noDefault")}</option>
                {active.map((l) => (
                  <option key={l.id} value={l.id}>
                    {pick(l, "name", locale)}
                  </option>
                ))}
              </select>
              <AnimatePresence>
                {saved === r.itemId && (
                  <motion.span initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ opacity: 0 }} transition={spring.pop} className="text-[13px] font-bold text-success-ink" aria-live="polite">
                    ✓
                  </motion.span>
                )}
              </AnimatePresence>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
