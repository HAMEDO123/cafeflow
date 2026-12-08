"use client";

import { Pencil, Phone, Receipt } from "@/components/ui/icons";
import { motion } from "motion/react";
import Link from "next/link";
import { useState } from "react";
import { Check, useAdminApi } from "@/components/admin/ui";
import { Button, Dialog, Input, Textarea } from "@/components/ui";
import { invDict } from "@/i18n/dictionaries/inventory";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { spring } from "@/lib/motion";
import { fmtQty, timeAgo, type Unit } from "./format";
import type { CatalogItem } from "./shared";

type Supplier = { id: number; name: string; phone: string | null; notes: string | null; active: boolean; items: { itemId: number; nameAr: string; nameEn: string }[]; receipts: number; totalFils: number; lastReceiptAt: string | null };
type ReceiptRow = {
  id: number;
  invoiceNo: string | null;
  total: number;
  createdAt: string;
  supplier: { name: string } | null;
  branch: { nameAr: string; nameEn: string };
  lines: { id: number; qtyPurchase: number; qtyBase: number; unitPrice: number; item: { nameAr: string; nameEn: string; baseUnit: Unit; purchaseUnitAr: string; purchaseUnitEn: string } }[];
};

export function SuppliersScreen({ supplierId, data }: { supplierId: number | null; data: { suppliers: Supplier[]; receipts: ReceiptRow[]; catalog: CatalogItem[] } }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const [editing, setEditing] = useState<Supplier | "new" | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[26px] leading-tight font-bold md:text-[28px]">{t("suppliersTitle")}</h1>
          <p className="mt-0.5 text-[12px] text-ink-3">{t("suppliersHint")}</p>
        </div>
        <Button onClick={() => setEditing("new")} className="rounded-full">
          {t("newSupplier")}
        </Button>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {data.suppliers.map((s, i) => (
          <motion.div key={s.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.sheet, delay: i * 0.05 }} className={cn("flex flex-col gap-2 rounded-[18px] border bg-sheet p-4", supplierId === s.id ? "border-season" : "border-line", !s.active && "opacity-60")}>
            <div className="flex items-start justify-between gap-2">
              <Link href={supplierId === s.id ? "/admin/suppliers" : `/admin/suppliers?supplier=${s.id}`} className="min-w-0">
                <p className="truncate text-[15px] font-bold hover:underline">{s.name}</p>
                {s.phone && (
                  <p className="mt-0.5 flex items-center gap-1 text-[12px] text-ink-3">
                    <Phone className="size-3" aria-hidden />
                    <bdi dir="ltr">{s.phone}</bdi>
                  </p>
                )}
              </Link>
              <button type="button" onClick={() => setEditing(s)} aria-label={t("edit")} className="flex size-10 shrink-0 items-center justify-center rounded-full text-ink-3 hover:bg-control hover:text-ink">
                <Pencil className="size-4" aria-hidden />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {s.items.slice(0, 8).map((it) => (
                <span key={it.itemId} className="rounded-full bg-control px-2 py-0.5 text-[11px] text-ink-2">
                  {pick(it, "name", locale)}
                </span>
              ))}
              {s.items.length > 8 && <span className="rounded-full bg-control px-2 py-0.5 text-[11px] text-ink-4">+{s.items.length - 8}</span>}
            </div>
            <div className="mt-auto flex items-center justify-between gap-2 border-t border-line pt-2 text-[12px] text-ink-3">
              <span>{t("receiptsCount", { n: s.receipts })}</span>
              <bdi className="font-semibold text-ink">{formatMoney(s.totalFils, locale)}</bdi>
            </div>
          </motion.div>
        ))}
      </div>

      <section className="overflow-hidden rounded-tile border border-line bg-sheet">
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3.5">
          <p className="text-[15px] font-bold">
            {t("receipts")}
            {supplierId ? ` · ${data.suppliers.find((s) => s.id === supplierId)?.name ?? ""}` : ""}
          </p>
        </div>
        {data.receipts.length === 0 && <p className="px-4 py-8 text-center text-ink-3">{t("noReceipts")}</p>}
        {data.receipts.map((r) => (
          <div key={r.id} className="flex items-start gap-3 border-b border-line px-4 py-3">
            <span className="flex size-[34px] shrink-0 items-center justify-center rounded-[10px] bg-action text-white" aria-hidden>
              <Receipt className="size-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-semibold">
                {r.supplier?.name ?? t("noSupplier")}
                {r.invoiceNo ? ` · #${r.invoiceNo}` : ""}
              </span>
              <span className="block truncate text-[12px] text-ink-4">
                {pick(r.branch, "name", locale)} ·{" "}
                {r.lines
                  .map((l) => `${fmtQty(l.qtyBase, l.item.baseUnit, t)} ${pick(l.item, "name", locale)}`)
                  .join(" · ")}
              </span>
            </span>
            <bdi className="shrink-0 text-[14px] font-bold">{formatMoney(r.total, locale)}</bdi>
            <span className="w-20 shrink-0 text-end text-[11px] text-ink-4">{timeAgo(r.createdAt, t, locale)}</span>
          </div>
        ))}
      </section>
      {editing && <SupplierDialog supplier={editing === "new" ? null : editing} catalog={data.catalog} onClose={() => setEditing(null)} />}
    </div>
  );
}

function SupplierDialog({ supplier, catalog, onClose }: { supplier: Supplier | null; catalog: CatalogItem[]; onClose: () => void }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useAdminApi();
  const [name, setName] = useState(supplier?.name ?? "");
  const [phone, setPhone] = useState(supplier?.phone ?? "");
  const [notes, setNotes] = useState(supplier?.notes ?? "");
  const [active, setActive] = useState(supplier?.active ?? true);
  const [itemIds, setItemIds] = useState<number[]>(supplier?.items.map((i) => i.itemId) ?? []);
  const [q, setQ] = useState("");
  const list = catalog.filter((c) => !q || c.nameAr.includes(q) || c.nameEn.toLowerCase().includes(q.toLowerCase())).slice(0, 80);
  const save = async () => {
    const ok = await call(supplier ? `/api/inventory/suppliers/${supplier.id}` : "/api/inventory/suppliers", { method: supplier ? "PATCH" : "POST", body: { name, phone: phone || null, notes: notes || null, active, itemIds }, success: t("saved") });
    if (ok) onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={supplier ? supplier.name : t("newSupplier").replace("+ ", "")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} className="flex-1">
            {t("cancel")}
          </Button>
          <Button onClick={save} loading={busy} disabled={!name.trim()} className="flex-1">
            {t("save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Input label={t("supplier")} value={name} onChange={(e) => setName(e.target.value)} />
        <Input label={t("phone")} value={phone} onChange={(e) => setPhone(e.target.value)} dir="ltr" inputMode="tel" />
        <Textarea label={t("note")} value={notes} onChange={(e) => setNotes(e.target.value)} />
        <Check checked={active} onChange={setActive} label={t("active")} />
        <p className="text-sm font-semibold text-ink-2">
          {t("suppliesItems")} ({itemIds.length})
        </p>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("search")} className="h-10 rounded-full border border-line bg-field px-4 text-[14px] text-ink" />
        <div className="flex max-h-56 flex-wrap gap-1.5 overflow-y-auto">
          {list.map((c) => {
            const on = itemIds.includes(c.id);
            return (
              <button key={c.id} type="button" aria-pressed={on} onClick={() => setItemIds(on ? itemIds.filter((x) => x !== c.id) : [...itemIds, c.id])} className={cn("h-9 rounded-full border px-3 text-[12px]", on ? "border-season bg-season-soft text-season-ink" : "border-line-3 text-ink-2")}>
                {pick(c, "name", locale)}
              </button>
            );
          })}
        </div>
      </div>
    </Dialog>
  );
}
