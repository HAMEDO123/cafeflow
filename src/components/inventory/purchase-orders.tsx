"use client";

import { Check, Copy, Croissant, MessageSquare, Minus, Plus, TriangleAlert, Truck, X } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Select } from "@/components/admin/ui";
import type { OrderWire } from "@/components/admin/bakery-order";
import { displayQty, unitKey, type BakeryStockItem } from "@/components/inventory/bakery-stock";
import { usePortal } from "@/components/portal/portal-context";
import { Button, Dialog, Input, useToast } from "@/components/ui";
import { errorMessage, errorsDict } from "@/i18n/dictionaries/errors";
import { invDict } from "@/i18n/dictionaries/inventory";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { fmtQty, money3, timeAgo, type Unit } from "./format";
import { ItemPicker, type CatalogItem } from "./shared";
import type { ReceiveFromOrder } from "./stock-modals";

export type SuggestRow = {
  itemId: number;
  nameAr: string;
  nameEn: string;
  baseUnit: Unit;
  purchaseUnitAr: string;
  purchaseUnitEn: string;
  purchaseFactor: number;
  costMf: number;
  onHand: number;
  par: number;
  level: "ok" | "low" | "out";
  /** base units already on the way (supplier orders, bakery requests, transfers) */
  onOrder: number;
  source: "supplier" | "bakery" | "none";
  suggestBase: number;
  suggestPurchase: number;
  suggestFils: number;
  suppliers: { supplierId: number; name: string; phone: string | null }[];
};

export type PurchaseOrderWire = {
  id: number;
  branchId: number;
  supplierId: number | null;
  supplierName: string;
  status: "ordered" | "received" | "cancelled";
  note: string | null;
  estimateFils: number;
  createdAt: string;
  sentAt: string | null;
  receivedAt: string | null;
  cancelledAt: string | null;
  branchAr: string;
  branchEn: string;
  orderedByName: string | null;
  receivedByName: string | null;
  lines: { id: number; itemId: number; nameAr: string; nameEn: string; baseUnit: Unit; purchaseUnitAr: string; purchaseUnitEn: string; purchaseFactor: number; qty: number; unitPrice: number; qtyReceived: number | null }[];
  waText: string;
  waPhone: string | null;
};

const waHref = (phone: string, text: string) => `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
const plain = (n: number) => String(Math.round(n * 1000) / 1000);
/** Purchase units are whole for pieces and packs; weights and volumes go by halves. */
const stepFor = (r: { purchaseFactor: number; baseUnit: Unit }) => (r.baseUnit !== "pcs" && r.purchaseFactor >= 1000 ? 0.5 : 1);
const unitPrice = (r: { costMf: number; purchaseFactor: number }) => Math.round((r.costMf * (r.purchaseFactor > 0 ? r.purchaseFactor : 1)) / 1000);

// --- suggested orders ---------------------------------------------------------------------------

type Choice = number | "bakery" | null;

/**
 * Items under par, grouped by who they're ordered from: one card per supplier (one order, one
 * WhatsApp message), one for the central bakery, and the items with no supplier yet.
 */
export function SuggestedOrders({ rows, onOrderCount, suppliers, bakeryRows, canOrder, onSeeOrders }: { rows: SuggestRow[]; onOrderCount: number; suppliers: { id: number; name: string }[]; bakeryRows: BakeryStockItem[]; canOrder: boolean; onSeeOrders: () => void }) {
  const t = useT(invDict);
  const te = useT(errorsDict);
  const { locale } = useLocale();
  const { portal } = usePortal();
  const router = useRouter();
  const toast = useToast();
  const free = useMemo(() => new Map(bakeryRows.map((r) => [r.itemId, Math.max(0, r.onHand - (r.asked ?? 0))])), [bakeryRows]);
  /** The most of an item the bakery can send, in purchase units. */
  const bakeryMax = (r: SuggestRow) => Math.floor(((free.get(r.itemId) ?? 0) / (r.purchaseFactor || 1)) / stepFor(r)) * stepFor(r);
  const [choice, setChoice] = useState<Record<number, Choice>>({});
  const [qty, setQty] = useState<Record<number, number>>({});
  const [off, setOff] = useState<Record<number, boolean>>({});
  const [review, setReview] = useState<{ supplierId: number; name: string; rows: SuggestRow[] } | null>(null);
  const [busy, setBusy] = useState(false);

  const choiceOf = (r: SuggestRow): Choice => (r.itemId in choice ? choice[r.itemId] : (r.suppliers[0]?.supplierId ?? (r.source === "bakery" ? "bakery" : null)));
  const qtyOf = (r: SuggestRow) => qty[r.itemId] ?? (choiceOf(r) === "bakery" ? Math.min(r.suggestPurchase, bakeryMax(r)) : r.suggestPurchase);
  const setQ = (r: SuggestRow, v: number) => setQty((q) => ({ ...q, [r.itemId]: Math.max(0, Math.round(v * 100) / 100) }));

  const groups = useMemo(() => {
    const out = new Map<string, { key: string; choice: Choice; title: string; rows: SuggestRow[] }>();
    for (const r of rows) {
      const c = choiceOf(r);
      const key = c === null ? "none" : c === "bakery" ? "bakery" : `s${c}`;
      const title = c === null ? t("poNoSupplierGroup") : c === "bakery" ? t("poBakeryGroup") : (suppliers.find((s) => s.id === c)?.name ?? r.suppliers.find((s) => s.supplierId === c)?.name ?? "—");
      const g = out.get(key) ?? { key, choice: c, title, rows: [] };
      g.rows.push(r);
      out.set(key, g);
    }
    // Suppliers first (most urgent first, as the rows come), then the bakery, then no supplier.
    return [...out.values()].sort((a, b) => Number(a.key === "none") - Number(b.key === "none") || Number(a.key === "bakery") - Number(b.key === "bakery"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, choice, suppliers, t]);

  const picked = (g: { rows: SuggestRow[] }) => g.rows.filter((r) => !off[r.itemId] && qtyOf(r) > 0);

  const orderBakery = async (g: { rows: SuggestRow[] }) => {
    const lines = picked(g).map((r) => ({ itemId: r.itemId, qty: Math.round(Math.min(qtyOf(r), bakeryMax(r)) * (r.purchaseFactor || 1) * 10_000) / 10_000 })).filter((l) => l.qty > 0);
    if (!lines.length) return;
    setBusy(true);
    try {
      await api("/api/stock-orders", { body: { lines, note: null }, app: portal });
      toast.success(t("poBakerySent"));
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(te, err));
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  if (!rows.length)
    return (
      <div className="flex flex-col gap-3">
        <p className="rounded-tile border border-line bg-sheet px-4 py-10 text-center text-ink-3">{t("reorderEmpty")}</p>
        {onOrderCount > 0 && <OnOrderNote n={onOrderCount} onSee={onSeeOrders} />}
      </div>
    );

  return (
    <div className="flex flex-col gap-4" data-suggested>
      {onOrderCount > 0 && <OnOrderNote n={onOrderCount} onSee={onSeeOrders} />}
      {groups.map((g, gi) => {
        const chosen = picked(g);
        const total = chosen.reduce((s, r) => s + qtyOf(r) * unitPrice(r), 0);
        const isBakery = g.choice === "bakery";
        const isNone = g.choice === null;
        const phone = !isBakery && !isNone ? g.rows[0].suppliers.find((s) => s.supplierId === g.choice)?.phone : null;
        return (
          <motion.section key={g.key} layout initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.sheet, delay: Math.min(gi, 6) * 0.04 }} className={cn("overflow-hidden rounded-tile border bg-sheet", isNone ? "border-warning/40" : "border-line")} data-supplier-group={g.key}>
            <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
              <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-[10px] text-white", isBakery ? "bg-season" : isNone ? "bg-warning" : "bg-ink")} aria-hidden>
                {isBakery ? <Croissant className="size-4" /> : isNone ? <TriangleAlert className="size-4" /> : <Truck className="size-4 rtl:-scale-x-100" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-bold">{g.title}</span>
                <span className="block text-[12px] text-ink-3">
                  {isNone ? t("poNoSupplierHint") : <>{t("poItems", { n: chosen.length })} · <bdi>{t("poApprox", { amount: money3(total, locale) })}</bdi>{!isBakery && phone === null && <span className="text-warning"> · {t("poNoPhone")}</span>}</>}
                </span>
              </span>
              {canOrder && !isNone && (
                <Button
                  size="sm"
                  disabled={!chosen.length || busy}
                  loading={isBakery && busy}
                  onClick={() => (isBakery ? void orderBakery(g) : setReview({ supplierId: g.choice as number, name: g.title, rows: chosen }))}
                  className="rounded-full px-4"
                  data-action={isBakery ? "order-bakery" : "order-supplier"}
                >
                  {isBakery ? (
                    t("poOrderBakery")
                  ) : (
                    <>
                      <span className="sm:hidden">{t("poOrderShort")}</span>
                      <span className="hidden sm:inline">{t("poOrderFrom", { name: g.title })}</span>
                    </>
                  )}
                </Button>
              )}
            </div>
            {g.rows.map((r) => {
              const q = qtyOf(r);
              const max = isBakery ? bakeryMax(r) : Infinity;
              const unit = pick(r, "purchaseUnit", locale);
              const choices = r.suppliers.length > 1 || isNone;
              return (
                <div key={r.itemId} className={cn("grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2.5 last:border-b-0 md:grid-cols-[auto_2fr_1.4fr_auto_1fr]", off[r.itemId] && "opacity-50")} data-suggest-item={r.itemId}>
                  {canOrder && !isNone ? (
                    <input type="checkbox" checked={!off[r.itemId]} onChange={(e) => setOff((o) => ({ ...o, [r.itemId]: !e.target.checked }))} aria-label={pick(r, "name", locale)} className="size-5 accent-[var(--color-action)]" />
                  ) : (
                    <span />
                  )}
                  <span className="min-w-0">
                    <span className="block truncate text-[14px] font-semibold">{pick(r, "name", locale)}</span>
                    <span className="flex flex-wrap items-center gap-x-2 text-[11.5px] text-ink-4">
                      <bdi className={cn("font-semibold", r.level === "out" ? "text-danger-ink" : "text-warning")}>{fmtQty(r.onHand, r.baseUnit, t)}</bdi>
                      <bdi>{t("par", { par: fmtQty(r.par, r.baseUnit, t) })}</bdi>
                      {r.onOrder > 0 && <span className="rounded-full bg-info-soft px-1.5 text-info-ink">{t("poOnTheWay", { qty: fmtQty(r.onOrder, r.baseUnit, t) })}</span>}
                      {isBakery && (max > 0 ? <span>{t("poAtBakery", { qty: `${displayQty(r.baseUnit, free.get(r.itemId) ?? 0)} ${t(unitKey(r.baseUnit))}` })}</span> : <span className="text-danger-ink">{t("poBakeryNone")}</span>)}
                    </span>
                  </span>
                  {canOrder && !isNone ? (
                    <span className="col-start-3 row-start-1 flex items-center gap-1 md:col-start-auto md:row-start-auto" dir="ltr">
                      <button type="button" onClick={() => setQ(r, q - stepFor(r))} disabled={q <= 0} aria-label={t("bkLess")} className="grid size-9 place-items-center rounded-full border border-line-strong disabled:opacity-30">
                        <Minus className="size-3.5" aria-hidden />
                      </button>
                      <input inputMode="decimal" value={q || ""} placeholder="0" onChange={(e) => setQ(r, Math.min(max, Number(e.target.value.replace(",", ".")) || 0))} aria-label={t("poQtyOf", { unit })} className="tabular h-9 w-14 rounded-control border border-line-strong bg-input text-center text-[15px] font-bold focus:border-season focus:outline-none" data-qty={r.itemId} />
                      <button type="button" onClick={() => setQ(r, Math.min(max, q + stepFor(r)))} disabled={q >= max} aria-label={t("bkMore")} className="grid size-9 place-items-center rounded-full bg-action text-white disabled:opacity-30">
                        <Plus className="size-3.5" aria-hidden />
                      </button>
                      <span className="ms-1 max-w-[90px] truncate text-[12px] text-ink-3" dir="auto">{unit}</span>
                    </span>
                  ) : (
                    <span className="col-start-3 row-start-1 text-[13px] font-semibold md:col-start-auto md:row-start-auto">
                      {plain(r.suggestPurchase)} {unit}
                    </span>
                  )}
                  <bdi className="hidden text-[13px] text-ink-2 md:block">{money3(q * unitPrice(r), locale)}</bdi>
                  {choices && canOrder ? (
                    <select
                      value={choiceOf(r) === null ? "" : String(choiceOf(r))}
                      onChange={(e) => setChoice((c) => ({ ...c, [r.itemId]: e.target.value === "" ? null : e.target.value === "bakery" ? "bakery" : Number(e.target.value) }))}
                      aria-label={t("supplier")}
                      className="col-span-2 col-start-2 h-9 min-w-0 rounded-control border border-line bg-field px-2 text-[12.5px] md:col-span-1 md:col-start-auto"
                      data-supplier-pick={r.itemId}
                    >
                      {isNone && <option value="">{t("poPickSupplier")}</option>}
                      {(isNone ? suppliers.map((s) => ({ supplierId: s.id, name: s.name })) : r.suppliers).map((s) => (
                        <option key={s.supplierId} value={s.supplierId}>
                          {s.name}
                        </option>
                      ))}
                      {r.source === "bakery" && <option value="bakery">{t("poBakeryGroup")}</option>}
                    </select>
                  ) : (
                    <span className="hidden md:block" />
                  )}
                </div>
              );
            })}
          </motion.section>
        );
      })}
      {review && <PlaceOrderDialog key={review.supplierId} supplierId={review.supplierId} name={review.name} rows={review.rows.map((r) => ({ ...r, qty: qtyOf(r) }))} onClose={() => setReview(null)} />}
    </div>
  );
}

function OnOrderNote({ n, onSee }: { n: number; onSee: () => void }) {
  const t = useT(invDict);
  return (
    <p className="flex flex-wrap items-center gap-2 rounded-tile border border-info/30 bg-info-soft px-4 py-2.5 text-[13px] text-info-ink" data-on-order-note>
      <Truck className="size-4 shrink-0 rtl:-scale-x-100" aria-hidden />
      <span className="flex-1">{t("poOnOrderNote", { n })}</span>
      <button type="button" onClick={onSee} className="font-bold underline underline-offset-4">
        {t("poSeeOrders")}
      </button>
    </p>
  );
}

type OrderLine = { itemId: number; nameAr: string; nameEn: string; purchaseUnitAr: string; purchaseUnitEn: string; purchaseFactor: number; costMf: number };

/**
 * Review an order, save it, then send it to the supplier on WhatsApp. From the suggestions it
 * starts filled; a new order (catalog given) picks the supplier and adds any items.
 */
function PlaceOrderDialog({ supplierId: preset, name, rows, onClose, suppliers, catalog }: { supplierId: number | null; name: string; rows: (OrderLine & { qty: number })[]; onClose: () => void; suppliers?: { id: number; name: string; items: { itemId: number }[] }[]; catalog?: CatalogItem[] }) {
  const t = useT(invDict);
  const te = useT(errorsDict);
  const { locale } = useLocale();
  const { portal } = usePortal();
  const router = useRouter();
  const toast = useToast();
  const [lines, setLines] = useState<(OrderLine & { qtyText: string })[]>(rows.map((r) => ({ itemId: r.itemId, nameAr: r.nameAr, nameEn: r.nameEn, purchaseUnitAr: r.purchaseUnitAr, purchaseUnitEn: r.purchaseUnitEn, purchaseFactor: r.purchaseFactor, costMf: r.costMf, qtyText: plain(r.qty) })));
  const [supplierId, setSupplierId] = useState<number | null>(preset);
  const supplier = suppliers?.find((s) => s.id === supplierId);
  // The supplier's own items first, then the rest of the catalog.
  const pickable = useMemo(() => {
    const own = new Set(supplier?.items.map((i) => i.itemId) ?? []);
    const free = (catalog ?? []).filter((c) => c.track !== false && !c.isPrepared && !lines.some((l) => l.itemId === c.id));
    return [...free.filter((c) => own.has(c.id)), ...free.filter((c) => !own.has(c.id))];
  }, [catalog, supplier, lines]);
  const addItem = (id: number) => {
    const c = catalog?.find((x) => x.id === id);
    if (!c) return;
    setLines((ls) => [...ls, { itemId: c.id, nameAr: c.nameAr, nameEn: c.nameEn, purchaseUnitAr: c.purchaseUnitAr ?? "", purchaseUnitEn: c.purchaseUnitEn ?? "", purchaseFactor: c.purchaseFactor ?? 1, costMf: c.costMf, qtyText: "1" }]);
  };
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<PurchaseOrderWire | null>(null);
  const used = lines.filter((l) => Number(l.qtyText) > 0);
  const total = used.reduce((s, l) => s + Number(l.qtyText) * unitPrice(l), 0);
  const close = () => {
    if (saved) router.refresh();
    onClose();
  };
  const save = async () => {
    setBusy(true);
    try {
      const out = await api<PurchaseOrderWire>("/api/inventory/purchase-orders", { body: { supplierId, note: note.trim() || null, lines: used.map((l) => ({ itemId: l.itemId, qty: Number(l.qtyText) })) }, app: portal });
      setSaved(out);
    } catch (err) {
      toast.error(errorMessage(te, err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={close}
      title={saved ? undefined : supplier || name ? t("poReviewTitle", { name: supplier?.name ?? name }) : t("poNewOrder")}
      // A new order is built here, so it gets room: wide, and tall enough for the item list to open.
      className={catalog ? "min-[700px]:w-[min(880px,calc(100%-32px))]" : "min-[700px]:w-[min(640px,calc(100%-32px))]"}
      footer={
        saved ? undefined : (
          <>
            <span className="me-auto text-[14px] text-ink-2">
              {t("total")}: <bdi className="font-bold text-ink">{money3(total, locale)}</bdi>
            </span>
            <Button onClick={save} loading={busy} disabled={!used.length || !supplierId} className="rounded-full px-6" data-action="save-order">
              {t("poSave")}
            </Button>
          </>
        )
      }
    >
      <AnimatePresence mode="wait" initial={false}>
        {saved ? (
          <motion.div key="saved" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={spring.sheet} className="flex flex-col items-center gap-3 py-2 text-center" data-order-saved={saved.id}>
            <span className="grid size-14 place-items-center rounded-full bg-action text-white">
              <Check className="size-7" aria-hidden />
            </span>
            <p className="text-[18px] font-bold">{t("poSaved", { id: saved.id })}</p>
            <p className="max-w-sm text-[13px] text-ink-3">{saved.waPhone ? t("poSavedHint") : t("poNoPhoneHint")}</p>
            <pre className="max-h-48 w-full overflow-auto rounded-control bg-well p-3 text-start font-sans text-[12.5px] whitespace-pre-wrap text-ink-2" dir="rtl">
              {saved.waText}
            </pre>
            <div className="flex w-full flex-col gap-2 sm:flex-row">
              {saved.waPhone && <WhatsAppLink order={saved} big />}
              <CopyButton text={saved.waText} />
            </div>
            <Button variant="ghost" onClick={close} className="rounded-full">
              {t("poDone")}
            </Button>
          </motion.div>
        ) : (
          <motion.div key="form" exit={{ opacity: 0 }} className={cn("flex flex-col gap-3", catalog && "min-h-[min(62vh,640px)]")}>
            <p className="text-[13px] text-ink-3">{t("poReviewHint")}</p>
            {suppliers && preset === null && (
              <Select label={t("supplier")} value={supplierId ?? ""} onChange={(e) => setSupplierId(Number(e.target.value) || null)} data-new-order-supplier>
                <option value="">{t("poPickSupplier")}</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
            {lines.length > 0 && (
            <ul className="divide-y divide-line rounded-card border border-line bg-well">
              {lines.map((l, i) => (
                <li key={l.itemId} className="flex items-center gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15.5px] font-semibold">{pick(l, "name", locale)}</span>
                    <bdi className="block text-[12.5px] text-ink-4">{money3(Number(l.qtyText) * unitPrice(l), locale)}</bdi>
                  </span>
                  <input
                    inputMode="decimal"
                    value={l.qtyText}
                    onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qtyText: e.target.value.replace(",", ".").replace(/[^\d.]/g, "") } : x)))}
                    aria-label={t("poQtyOf", { unit: pick(l, "purchaseUnit", locale) })}
                    className="tabular h-12 w-20 rounded-control border border-line-strong bg-input text-center text-[17px] font-bold focus:border-season focus:outline-none"
                    dir="ltr"
                  />
                  <span className="w-24 truncate text-[13px] text-ink-3">{pick(l, "purchaseUnit", locale)}</span>
                  <button type="button" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label={t("remove")} className="grid size-9 place-items-center rounded-full text-ink-4 hover:text-danger-ink" disabled={lines.length === 1 && !catalog}>
                    <X className="size-4" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
            )}
            {catalog && <ItemPicker key={lines.length} items={pickable} value={null} onChange={addItem} label={t("poAddItem")} />}
            <Input label={t("poNote")} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </motion.div>
        )}
      </AnimatePresence>
    </Dialog>
  );
}

/** Opens WhatsApp with the message ready and records that the order went out. */
function WhatsAppLink({ order, big = false }: { order: PurchaseOrderWire; big?: boolean }) {
  const t = useT(invDict);
  const { portal } = usePortal();
  const router = useRouter();
  if (!order.waPhone) return null;
  return (
    <a
      href={waHref(order.waPhone, order.waText)}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => void api(`/api/inventory/purchase-orders/${order.id}/sent`, { method: "POST", app: portal }).then(() => router.refresh(), () => undefined)}
      className={cn("flex items-center justify-center gap-2 rounded-full bg-[#25D366] font-bold text-white hover:brightness-105", big ? "h-12 flex-1 px-5 text-[15px]" : "h-10 px-4 text-[13px]")}
      data-action="whatsapp"
    >
      <MessageSquare className="size-4" aria-hidden />
      {big ? t("poSendWa") : t("poResendWa")}
    </a>
  );
}

function CopyButton({ text, small = false }: { text: string; small?: boolean }) {
  const t = useT(invDict);
  const toast = useToast();
  return (
    <button
      type="button"
      onClick={() => void navigator.clipboard?.writeText(text).then(() => toast.success(t("poCopied")), () => undefined)}
      className={cn("flex items-center justify-center gap-2 rounded-full border border-line-strong bg-field-2 font-semibold", small ? "h-10 px-4 text-[13px]" : "h-12 flex-1 px-5 text-[15px]")}
      data-action="copy-message"
    >
      <Copy className="size-4" aria-hidden />
      {t("poCopy")}
    </button>
  );
}

// --- orders placed -----------------------------------------------------------------------------

/** Orders from suppliers: receive, send again, cancel. */
export function SupplierOrders({ orders, canOrder, showBranch, onReceive, suppliers = [], catalog = [] }: { orders: PurchaseOrderWire[]; canOrder: boolean; showBranch: boolean; onReceive: (o: ReceiveFromOrder) => void; suppliers?: { id: number; name: string; items: { itemId: number }[] }[]; catalog?: CatalogItem[] }) {
  const t = useT(invDict);
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [cancelling, setCancelling] = useState<PurchaseOrderWire | null>(null);
  const [creating, setCreating] = useState(false);
  const list = onlyOpen ? orders.filter((o) => o.status === "ordered") : orders;
  const newButton = canOrder && (
    <Button size="sm" className="ms-auto rounded-full px-4" onClick={() => setCreating(true)} data-action="new-order">
      <Plus className="size-4" aria-hidden />
      {t("poNewOrder")}
    </Button>
  );
  const dialog = creating && <PlaceOrderDialog supplierId={null} name="" rows={[]} suppliers={suppliers} catalog={catalog} onClose={() => setCreating(false)} />;
  if (!orders.length)
    return (
      <div className="flex flex-col gap-3">
        {newButton && <div className="flex">{newButton}</div>}
        <p className="rounded-tile border border-line bg-sheet px-4 py-10 text-center text-ink-3">{t(canOrder ? "poNoneNew" : "poNone")}</p>
        {dialog}
      </div>
    );
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {[true, false].map((v) => (
          <button key={String(v)} type="button" aria-pressed={onlyOpen === v} onClick={() => setOnlyOpen(v)} className={cn("h-10 rounded-full border px-3.5 text-[13px] font-semibold", onlyOpen === v ? "border-ink bg-invert text-invert-ink" : "border-line-3 text-ink-2")}>
            {v ? `${t("poFilterOpen")} (${orders.filter((o) => o.status === "ordered").length})` : t("poFilterAll")}
          </button>
        ))}
        {newButton}
      </div>
      {list.length === 0 ? (
        <p className="rounded-tile border border-dashed border-line-2 px-4 py-8 text-center text-ink-3">{t("poNoneOpen")}</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {list.map((o, i) => (
            <PurchaseCard key={o.id} o={o} index={i} canOrder={canOrder} showBranch={showBranch} onReceive={onReceive} onCancel={() => setCancelling(o)} />
          ))}
        </div>
      )}
      {cancelling && <CancelDialog order={cancelling} onClose={() => setCancelling(null)} />}
      {dialog}
    </div>
  );
}

function PurchaseCard({ o, index, canOrder, showBranch, onReceive, onCancel }: { o: PurchaseOrderWire; index: number; canOrder: boolean; showBranch: boolean; onReceive: (o: ReceiveFromOrder) => void; onCancel: () => void }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const open = o.status === "ordered";
  const who = [o.orderedByName && t("poOrderedBy", { name: o.orderedByName }), timeAgo(o.createdAt, t, locale)].filter(Boolean).join(" · ");
  return (
    <motion.article initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.sheet, delay: Math.min(index, 8) * 0.04 }} className={cn("flex flex-col rounded-tile border bg-sheet p-4", open ? "border-info/40" : "border-line")} data-purchase-order={o.id} data-status={o.status}>
      <div className="flex items-start gap-3">
        <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-[10px] text-white", open ? "bg-info" : o.status === "received" ? "bg-action" : "bg-ink-4")} aria-hidden>
          <Truck className="size-4 rtl:-scale-x-100" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-bold">{o.supplierName}</span>
          <span className="block truncate text-[12px] text-ink-4">
            <bdi dir="ltr">PO-{o.id}</bdi>
            {showBranch && ` · ${pick({ nameAr: o.branchAr, nameEn: o.branchEn }, "name", locale)}`} · {who}
          </span>
        </span>
        <span className={cn("relative shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold", open ? "bg-info-soft text-info-ink" : o.status === "received" ? "bg-action-soft text-success-ink" : "bg-control text-ink-3")}>
          {open && <span className="inv-pulse absolute inset-0 rounded-full bg-info/25" aria-hidden />}
          <span className="relative">{t(open ? "poWaiting" : o.status === "received" ? "poReceived" : "poCancelled")}</span>
        </span>
      </div>
      <ul className="mt-3 flex flex-col gap-1 text-[13.5px]">
        {o.lines.map((l) => {
          const unit = pick(l, "purchaseUnit", locale);
          const diff = l.qtyReceived === null ? 0 : Math.round((l.qtyReceived - l.qty) * 1000) / 1000;
          return (
            <li key={l.id} className="flex items-baseline justify-between gap-2">
              <span className="truncate">{pick(l, "name", locale)}</span>
              <span className="shrink-0 text-end">
                <bdi className="font-semibold">
                  {plain(l.qty)} {unit}
                </bdi>
                {diff !== 0 && <span className={cn("ms-2 text-[12px] font-semibold", diff < 0 ? "text-danger-ink" : "text-warning")}>{t(diff < 0 ? "poShort" : "poOver", { qty: `${plain(Math.abs(diff))} ${unit}` })}</span>}
              </span>
            </li>
          );
        })}
      </ul>
      {o.note && <p className="mt-2 text-[12.5px] text-ink-2">“{o.note}”</p>}
      <p className="mt-2 text-[12px] text-ink-4">
        <bdi>{t("poApprox", { amount: money3(o.estimateFils, locale) })}</bdi>
        {" · "}
        {open ? (o.sentAt ? t("poSentAt", { when: timeAgo(o.sentAt, t, locale) }) : <span className="text-warning">{t("poNotSent")}</span>) : o.status === "received" ? [o.receivedByName && t("poReceivedBy", { name: o.receivedByName }), o.receivedAt && timeAgo(o.receivedAt, t, locale)].filter(Boolean).join(" · ") : o.cancelledAt && timeAgo(o.cancelledAt, t, locale)}
      </p>
      {open && canOrder && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <Button size="sm" className="rounded-full px-5" onClick={() => onReceive({ id: o.id, branchId: o.branchId, supplierId: o.supplierId, supplierName: o.supplierName, lines: o.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPrice: l.unitPrice })) })} data-action="receive-order">
            {t("poReceive")}
          </Button>
          {o.waPhone ? <WhatsAppLink order={o} /> : <CopyButton text={o.waText} small />}
          <button type="button" onClick={onCancel} className="ms-auto flex min-h-10 items-center gap-1 px-2 text-[12.5px] font-semibold text-danger-ink" data-action="cancel-order">
            <X className="size-3.5" aria-hidden />
            {t("poCancel")}
          </button>
        </div>
      )}
    </motion.article>
  );
}

function CancelDialog({ order, onClose }: { order: PurchaseOrderWire; onClose: () => void }) {
  const t = useT(invDict);
  const te = useT(errorsDict);
  const { portal } = usePortal();
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await api(`/api/inventory/purchase-orders/${order.id}/cancel`, { method: "POST", app: portal });
      router.refresh();
      onClose();
    } catch (err) {
      toast.error(errorMessage(te, err));
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("poCancel")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} className="rounded-full">
            {t("poKeep")}
          </Button>
          <Button variant="danger" onClick={go} loading={busy} className="rounded-full px-5" data-action="confirm-cancel">
            {t("poCancel")}
          </Button>
        </>
      }
    >
      <p className="text-[14px] text-ink-2">{t("poCancelConfirm", { id: order.id })}</p>
    </Dialog>
  );
}

/** The owner's view of branches' bakery orders (read only). */
export function BakeryOrdersList({ orders, showBranch }: { orders: OrderWire[]; showBranch: boolean }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  if (!orders.length) return <p className="rounded-tile border border-line bg-sheet px-4 py-10 text-center text-ink-3">{t("poBakeryOrdersNone")}</p>;
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3" data-bakery-orders>
      {orders.map((o) => (
        <div key={o.id} className={cn("rounded-tile border bg-sheet p-3.5", o.status === "open" ? "border-season-line" : "border-line")} data-order={o.id} data-status={o.status}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold">{showBranch ? pick({ nameAr: o.branchAr, nameEn: o.branchEn }, "name", locale) : (o.requestedByName ?? "—")}</span>
            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-bold", o.status === "open" ? "bg-season-soft text-season-ink" : o.status === "sent" ? "bg-action-soft text-success-ink" : "bg-control text-ink-3")}>{t(o.status === "open" ? "ordWaiting" : o.status === "sent" ? "ordSentByBakery" : o.reply ? "rqDeclinedLabel" : "ordCancelled")}</span>
          </div>
          <p className="mt-1 text-[12px] text-ink-3">
            {showBranch && `${o.requestedByName ?? "—"} · `}
            {timeAgo(o.createdAt, t, locale)}
          </p>
          <ul className="mt-2 flex flex-col gap-0.5 text-[13px]">
            {o.lines.map((l) => (
              <li key={l.itemId} className="flex justify-between gap-2">
                <span className="truncate">{pick(l, "name", locale)}</span>
                <bdi className="font-semibold">{fmtQty(l.qty, l.baseUnit, t)}</bdi>
              </li>
            ))}
          </ul>
          {o.note && <p className="mt-2 text-[12px] text-ink-2">“{o.note}”</p>}
          {o.reply && <p className="mt-1 text-[12px] text-danger-ink">{t("rqBakerySaid", { reply: o.reply })}</p>}
        </div>
      ))}
    </div>
  );
}
