"use client";

import { X } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { Select, useAdminApi } from "@/components/admin/ui";
import { Button, Dialog, Input } from "@/components/ui";
import { invDict } from "@/i18n/dictionaries/inventory";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { formatMoney, parseAmount } from "@/lib/money";
import { addDaysIso, ammanToday, fmtQty } from "./format";
import { DoneCheck, ItemPicker, NumField, type CatalogItem, type SiteOption } from "./shared";

export type LocationRow = { id: number; branchId: number; nameAr: string; nameEn: string; type: string; tempMin: number | null; tempMax: number | null };
export type SupplierRow = { id: number; name: string; items: { itemId: number }[] };

/** Shell: a dialog that turns into the drawn check, then closes. */
function OpDialog({ open, onClose, title, done, doneText, footer, children }: { open: boolean; onClose: () => void; title: string; done: boolean; doneText: string; footer: React.ReactNode; children: React.ReactNode }) {
  useEffect(() => {
    if (!done) return;
    const id = setTimeout(onClose, 1500);
    return () => clearTimeout(id);
  }, [done, onClose]);
  return (
    <Dialog open={open} onClose={() => !done && onClose()} title={done ? undefined : title} hideClose={done} footer={done ? undefined : footer} className="min-[700px]:w-[min(560px,calc(100%-32px))]">
      <AnimatePresence mode="wait" initial={false}>
        {done ? (
          <motion.div key="done" initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: "spring", stiffness: 300, damping: 22 }}>
            <DoneCheck label={doneText} />
          </motion.div>
        ) : (
          <motion.div key="form" exit={{ opacity: 0 }}>
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </Dialog>
  );
}

type ReceiveLine = { itemId: number | null; qty: string; price: string; locationId: number | null; expiresOn: string };

/** A supplier order being received: the delivery starts as what was ordered. */
export type ReceiveFromOrder = { id: number; branchId: number; supplierId: number | null; supplierName: string; lines: { itemId: number; qty: number; unitPrice: number }[] };

export function ReceiveModal({ open, onClose, siteId, sites, catalog, suppliers, locations, presetItem, fromOrder = null }: { open: boolean; onClose: () => void; siteId: number | null; sites: SiteOption[]; catalog: CatalogItem[]; suppliers: SupplierRow[]; locations: LocationRow[]; presetItem?: number | null; fromOrder?: ReceiveFromOrder | null }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useAdminApi();
  const [site, setSite] = useState<number | null>(fromOrder?.branchId ?? siteId);
  const [supplierId, setSupplierId] = useState<number | null>(fromOrder?.supplierId ?? null);
  const [invoice, setInvoice] = useState("");
  const blank = (itemId: number | null = null): ReceiveLine => {
    const c = catalog.find((x) => x.id === itemId);
    return { itemId, qty: "", price: c ? ((c.costMf * (c.purchaseFactor ?? 1)) / 1_000_000).toFixed(3) : "", locationId: null, expiresOn: c?.shelfLifeDays ? addDaysIso(ammanToday(), c.shelfLifeDays) : "" };
  };
  const [lines, setLines] = useState<ReceiveLine[]>(() =>
    fromOrder ? fromOrder.lines.map((l) => ({ ...blank(l.itemId), qty: String(Math.round(l.qty * 1000) / 1000), price: (l.unitPrice / 1000).toFixed(3) })) : [blank(presetItem ?? null)],
  );
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!presetItem) return;
    const s = suppliers.find((x) => x.items.some((i) => i.itemId === presetItem));
    if (s) setSupplierId(s.id);
  }, [presetItem, suppliers]);
  const siteLocs = locations.filter((l) => l.branchId === site);
  const total = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (parseAmount(l.price) ?? 0), 0);
  const used = lines.filter((l) => l.itemId && Number(l.qty) > 0);
  // Every line needs a readable price: a blank one would be saved as free and pull the cost down.
  const valid = site && used.length > 0 && used.every((l) => parseAmount(l.price) !== null);
  const submit = async () => {
    const body = {
      branchId: site,
      supplierId,
      purchaseOrderId: fromOrder?.id ?? null,
      invoiceNo: invoice || null,
      lines: lines.filter((l) => l.itemId && Number(l.qty) > 0).map((l) => ({ itemId: l.itemId!, qty: Number(l.qty), unitPrice: parseAmount(l.price)!, locationId: l.locationId, expiresOn: l.expiresOn || null })),
    };
    if (await call("/api/inventory/receive", { body })) setDone(true);
  };
  return (
    <OpDialog
      open={open}
      onClose={onClose}
      title={fromOrder ? t("poReceiveTitle", { id: fromOrder.id }) : t("receiveTitle")}
      done={done}
      doneText={t("receiveDone")}
      footer={
        <>
          <span className="me-auto text-[14px] text-ink-2">
            {t("total")}: <bdi className="font-bold text-ink">{formatMoney(Math.round(total), locale, 3)}</bdi>
          </span>
          <Button onClick={submit} loading={busy} disabled={!valid} className="rounded-full px-6">
            {t("confirm")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {fromOrder && <p className="rounded-control bg-info-soft px-3 py-2 text-[13px] text-info-ink" data-receive-order={fromOrder.id}>{t("poReceiveHint")}</p>}
        {siteId === null && !fromOrder && (
          <Select label={t("site")} value={site ?? ""} onChange={(e) => setSite(Number(e.target.value) || null)}>
            <option value="">{t("pickSite")}</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {pick(s, "name", locale)}
              </option>
            ))}
          </Select>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Select label={t("supplier")} value={supplierId ?? ""} disabled={!!fromOrder} onChange={(e) => setSupplierId(Number(e.target.value) || null)}>
            <option value="">{fromOrder ? fromOrder.supplierName : t("noSupplier")}</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <Input label={t("invoice")} value={invoice} onChange={(e) => setInvoice(e.target.value)} dir="ltr" />
        </div>
        {lines.map((l, i) => {
          const c = catalog.find((x) => x.id === l.itemId);
          const pu = c ? (locale === "ar" ? c.purchaseUnitAr : c.purchaseUnitEn) : "";
          return (
            <motion.div key={i} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-2 rounded-card border border-line bg-well p-3">
              <div className="flex items-end gap-2">
                <ItemPicker className="flex-1" items={catalog} value={l.itemId} onChange={(id) => setLines(lines.map((x, j) => (j === i ? { ...blank(id), qty: x.qty } : x)))} label={t("item")} />
                {lines.length > 1 && (
                  <button type="button" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label={t("remove")} className="flex size-11 items-center justify-center rounded-control text-ink-4 hover:text-danger-ink">
                    <X className="size-4" aria-hidden />
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <NumField label={t("qtyIn", { unit: pu || "—" })} value={l.qty} onChange={(v) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: v } : x)))} />
                <NumField label={t("unitPrice")} value={l.price} onChange={(v) => setLines(lines.map((x, j) => (j === i ? { ...x, price: v } : x)))} />
                <Select label={t("putIn")} value={l.locationId ?? ""} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, locationId: Number(e.target.value) || null } : x)))}>
                  <option value="">{t("defaultLocation")}</option>
                  {siteLocs.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {pick(loc, "name", locale)}
                    </option>
                  ))}
                </Select>
                <Input label={t("expiry")} type="date" value={l.expiresOn} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, expiresOn: e.target.value } : x)))} dir="ltr" />
              </div>
              {c && Number(l.qty) > 0 && <p className="text-[12px] text-ink-3">= {fmtQty(Number(l.qty) * (c.purchaseFactor ?? 1), c.baseUnit, t)}</p>}
            </motion.div>
          );
        })}
        <button type="button" onClick={() => setLines([...lines, blank()])} className="h-11 rounded-control border border-dashed border-line-3 text-[13px] text-ink hover:border-line-hover">
          {t("addLine")}
        </button>
      </div>
    </OpDialog>
  );
}

export function TransferModal({ open, onClose, siteId, sites, catalog, presetItem }: { open: boolean; onClose: () => void; siteId: number | null; sites: SiteOption[]; catalog: CatalogItem[]; presetItem?: number | null }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useAdminApi();
  const [from, setFrom] = useState<number | null>(siteId);
  const [to, setTo] = useState<number | null>(null);
  const [lines, setLines] = useState<{ itemId: number | null; qty: string }[]>([{ itemId: presetItem ?? null, qty: "" }]);
  const [note, setNote] = useState("");
  const [done, setDone] = useState(false);
  const valid = from && to && from !== to && lines.some((l) => l.itemId && Number(l.qty) > 0);
  const toSite = sites.find((s) => s.id === to);
  const submit = async () => {
    const body = { fromBranchId: from, toBranchId: to, note: note || null, lines: lines.filter((l) => l.itemId && Number(l.qty) > 0).map((l) => ({ itemId: l.itemId!, qty: baseQty(catalog, l.itemId!, Number(l.qty)) })) };
    if (await call("/api/inventory/transfers", { body })) setDone(true);
  };
  return (
    <OpDialog
      open={open}
      onClose={onClose}
      title={t("transferTitle")}
      done={done}
      doneText={toSite ? t("dispatchSent", { site: pick(toSite, "name", locale) }) : t("transferDone")}
      footer={
        <Button onClick={submit} loading={busy} disabled={!valid} block className="rounded-full">
          {t("confirm")}
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <Select label={t("from")} value={from ?? ""} onChange={(e) => setFrom(Number(e.target.value) || null)}>
            <option value="">{t("pickSite")}</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {pick(s, "name", locale)}
              </option>
            ))}
          </Select>
          <Select label={t("to")} value={to ?? ""} onChange={(e) => setTo(Number(e.target.value) || null)}>
            <option value="">{t("pickSite")}</option>
            {sites
              .filter((s) => s.id !== from)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {pick(s, "name", locale)}
                </option>
              ))}
          </Select>
        </div>
        {lines.map((l, i) => {
          const c = catalog.find((x) => x.id === l.itemId);
          return (
            <div key={i} className="flex items-end gap-2">
              <ItemPicker className="flex-1" items={catalog} value={l.itemId} onChange={(id) => setLines(lines.map((x, j) => (j === i ? { ...x, itemId: id } : x)))} label={i === 0 ? t("item") : undefined} />
              <NumField className="w-36" label={i === 0 ? t("qty") : undefined} value={l.qty} onChange={(v) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: v } : x)))} suffix={c ? bigUnit(c, t) : undefined} />
            </div>
          );
        })}
        <button type="button" onClick={() => setLines([...lines, { itemId: null, qty: "" }])} className="h-11 rounded-control border border-dashed border-line-3 text-[13px] text-ink hover:border-line-hover">
          {t("addLine")}
        </button>
        <Input label={t("note")} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
    </OpDialog>
  );
}

/** Quantities are typed in kg / L / pcs for readability and sent in base units. */
const bigUnit = (c: CatalogItem, t: ReturnType<typeof useT<keyof (typeof invDict)["ar"]>>) => (c.baseUnit === "pcs" ? t("u_pcs") : c.baseUnit === "g" ? t("u_kg") : t("u_l"));
export const baseQty = (catalog: CatalogItem[], itemId: number, typed: number) => {
  const c = catalog.find((x) => x.id === itemId);
  return c && c.baseUnit !== "pcs" ? typed * 1000 : typed;
};

export function WasteModal({ open, onClose, siteId, sites, catalog, locations, preset }: { open: boolean; onClose: () => void; siteId: number | null; sites: SiteOption[]; catalog: CatalogItem[]; locations: LocationRow[]; preset?: { itemId: number; batchId?: number; locationId?: number | null; qty?: number } | null }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useAdminApi();
  const [site, setSite] = useState<number | null>(siteId);
  const [itemId, setItemId] = useState<number | null>(preset?.itemId ?? null);
  const c = catalog.find((x) => x.id === itemId);
  const [qty, setQty] = useState(preset?.qty != null && c ? String(c.baseUnit === "pcs" ? preset.qty : preset.qty / 1000) : "");
  const [reason, setReason] = useState<"expired" | "damaged" | "spilled" | "other">(preset?.batchId ? "expired" : "damaged");
  const [locationId, setLocationId] = useState<number | null>(preset?.locationId ?? null);
  const [note, setNote] = useState("");
  const [done, setDone] = useState(false);
  const siteLocs = locations.filter((l) => l.branchId === site);
  const submit = async () => {
    if (!itemId) return;
    const body = { branchId: site, itemId, qty: baseQty(catalog, itemId, Number(qty)), reason, locationId, batchId: preset?.batchId ?? null, note: note || null };
    if (await call("/api/inventory/waste", { body })) setDone(true);
  };
  return (
    <OpDialog
      open={open}
      onClose={onClose}
      title={t("wasteTitle")}
      done={done}
      doneText={t("wasteDone")}
      footer={
        <Button variant="danger" onClick={submit} loading={busy} disabled={!site || !itemId || !(Number(qty) > 0)} block className="rounded-full">
          {t("confirm")}
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        {siteId === null && (
          <Select label={t("site")} value={site ?? ""} onChange={(e) => setSite(Number(e.target.value) || null)}>
            <option value="">{t("pickSite")}</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {pick(s, "name", locale)}
              </option>
            ))}
          </Select>
        )}
        <ItemPicker items={catalog} value={itemId} onChange={setItemId} label={t("item")} />
        <NumField label={t("qty")} value={qty} onChange={setQty} suffix={c ? bigUnit(c, t) : undefined} />
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-ink-2">{t("reason")}</span>
          <div className="flex flex-wrap gap-2">
            {(["expired", "damaged", "spilled", "other"] as const).map((r) => (
              <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)} className={cn("h-10 rounded-full border px-3.5 text-[13px] font-semibold", reason === r ? "border-danger bg-danger-soft text-danger-ink" : "border-line-3 text-ink-2")}>
                {t(`wr_${r}`)}
              </button>
            ))}
          </div>
        </div>
        {!preset?.batchId && (
          <Select label={t("location")} value={locationId ?? ""} onChange={(e) => setLocationId(Number(e.target.value) || null)}>
            <option value="">{t("defaultLocation")}</option>
            {siteLocs.map((l) => (
              <option key={l.id} value={l.id}>
                {pick(l, "name", locale)}
              </option>
            ))}
          </Select>
        )}
        <Input label={t("note")} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
    </OpDialog>
  );
}

export function MoveModal({ open, onClose, batch, locations }: { open: boolean; onClose: () => void; batch: { batchId: number; itemId: number; nameAr: string; nameEn: string; qty: number; baseUnit: "g" | "ml" | "pcs"; locationId: number; branchId: number }; locations: LocationRow[] }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useAdminApi();
  const options = useMemo(() => locations.filter((l) => l.branchId === batch.branchId && l.id !== batch.locationId), [locations, batch]);
  const [to, setTo] = useState<number | null>(options[0]?.id ?? null);
  const [done, setDone] = useState(false);
  const submit = async () => {
    if (await call("/api/inventory/move", { body: { batchId: batch.batchId, toLocationId: to } })) setDone(true);
  };
  return (
    <OpDialog
      open={open}
      onClose={onClose}
      title={`${t("moveTo")} · ${pick(batch, "name", locale)}`}
      done={done}
      doneText={t("moved")}
      footer={
        <Button onClick={submit} loading={busy} disabled={!to} block className="rounded-full">
          {t("confirm")}
        </Button>
      }
    >
      <p className="mb-3 text-[14px] text-ink-2">{fmtQty(batch.qty, batch.baseUnit, t)}</p>
      <div className="flex flex-wrap gap-2">
        {options.map((l) => (
          <button key={l.id} type="button" aria-pressed={to === l.id} onClick={() => setTo(l.id)} className={cn("h-11 rounded-full border px-4 text-[14px] font-semibold", to === l.id ? "border-season bg-season text-white" : "border-line-3 text-ink-2")}>
            {pick(l, "name", locale)}
          </button>
        ))}
      </div>
    </OpDialog>
  );
}
