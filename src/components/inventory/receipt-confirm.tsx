"use client";

import { PackageCheck } from "@/components/ui/icons";
import { motion } from "motion/react";
import { useState } from "react";
import { useAdminApi } from "@/components/admin/ui";
import { Button, Dialog } from "@/components/ui";
import { pick } from "@/i18n/config";
import { invDict } from "@/i18n/dictionaries/inventory";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { fmtQty, timeAgo, type Unit } from "./format";

export type ReceiptTransfer = {
  id: number;
  status: "sent" | "received" | "cancelled";
  sentAt: string;
  receivedAt: string | null;
  confirmedAt?: string | null;
  from: { nameAr: string; nameEn: string };
  to: { nameAr: string; nameEn: string };
  receiver: { name: string } | null;
  driverName?: string | null;
  driverPlate?: string | null;
  driverPhone?: string | null;
  lines: { id: number; itemId: number; qtySent: number; qtyReceived: number | null; item: { nameAr: string; nameEn: string; baseUnit: Unit } }[];
};

/** Grams and millilitres are typed as kg and L. */
const factor = (u: Unit) => (u === "pcs" ? 1 : 1000);
const shown = (u: Unit, base: number) => String(Math.round((base / factor(u)) * 1000) / 1000);
const bigUnit = (u: Unit) => (u === "g" ? "u_kg" : u === "ml" ? "u_l" : "u_pcs");

/**
 * mode "receive": a manager counts a shipment in (starts at what was sent; confirmed at once).
 * mode "confirm": the manager checks what their staff counted, corrects a line if needed, confirms.
 */
export function ReceiptDialog({ transfer, mode, onClose }: { transfer: ReceiptTransfer; mode: "receive" | "confirm"; onClose: () => void }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useAdminApi();
  const start = (l: ReceiptTransfer["lines"][number]) => shown(l.item.baseUnit, mode === "receive" ? l.qtySent : (l.qtyReceived ?? 0));
  const [qty, setQty] = useState<Record<number, string>>(() => Object.fromEntries(transfer.lines.map((l) => [l.id, start(l)])));
  const base = (l: ReceiptTransfer["lines"][number]) => Math.round((Number((qty[l.id] ?? "").replace(",", ".")) || 0) * factor(l.item.baseUnit) * 10_000) / 10_000;
  const valid = transfer.lines.every((l) => (qty[l.id] ?? "").trim() !== "" && Number.isFinite(Number(qty[l.id].replace(",", "."))));
  const submit = async () => {
    if (mode === "receive") {
      const out = await call(`/api/inventory/transfers/${transfer.id}/receive`, { body: { lines: transfer.lines.map((l) => ({ lineId: l.id, qtyReceived: base(l) })) }, success: t("received") });
      if (out) onClose();
      return;
    }
    // Only the lines the manager changed.
    const lines = transfer.lines.filter((l) => Math.abs(base(l) - (l.qtyReceived ?? 0)) > 1e-6).map((l) => ({ lineId: l.id, qtyReceived: base(l) }));
    const out = await call(`/api/inventory/transfers/${transfer.id}/confirm`, { body: { lines }, success: t("tcConfirmed") });
    if (out) onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t(mode === "receive" ? "tcReceiveTitle" : "tcTitle", { id: transfer.id })}
      className="min-[700px]:w-[min(560px,calc(100%-32px))]"
      footer={
        <Button onClick={submit} loading={busy} disabled={!valid} className="ms-auto rounded-full px-6" data-action={mode === "receive" ? "receive-transfer" : "confirm-receipt"}>
          {t(mode === "receive" ? "confirmReceipt" : "tcConfirm")}
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-[13px] text-ink-3">
          {pick(transfer.from, "name", locale)} → {pick(transfer.to, "name", locale)} · {timeAgo(transfer.receivedAt ?? transfer.sentAt, t, locale)}
          {transfer.driverName && <span className="block">{t("driverLine", { name: transfer.driverName, plate: `⁦${transfer.driverPlate ?? "—"}⁩`, phone: `⁦${transfer.driverPhone ?? "—"}⁩` })}</span>}
        </p>
        <p className="rounded-control bg-info-soft px-3 py-2 text-[13px] text-info-ink">{mode === "receive" ? t("tcReceiveHint") : t("tcHint", { name: transfer.receiver?.name ?? "—" })}</p>
        <div className="overflow-hidden rounded-card border border-line">
          <div className="grid grid-cols-[1fr_70px_120px] gap-2 border-b border-line bg-well px-3 py-2 text-[12px] text-ink-4">
            <span />
            <span className="text-center">{t("tcSent")}</span>
            <span className="text-center">{t(mode === "receive" ? "received" : "tcCounted")}</span>
          </div>
          {transfer.lines.map((l) => {
            const diff = Math.round((base(l) - l.qtySent) * 10_000) / 10_000;
            return (
              <div key={l.id} className={cn("grid grid-cols-[1fr_70px_120px] items-center gap-2 border-b border-line px-3 py-2 last:border-b-0", Math.abs(diff) > 1e-6 && "bg-warning-soft/50")} data-receipt-line={l.id}>
                <span className="min-w-0">
                  <span className="block truncate text-[14px] font-semibold">{pick(l.item, "name", locale)}</span>
                  {Math.abs(diff) > 1e-6 && <bdi className={cn("text-[11.5px] font-semibold", diff < 0 ? "text-danger-ink" : "text-warning")}>{t("tcDiff", { qty: `${diff > 0 ? "+" : "−"}${fmtQty(Math.abs(diff), l.item.baseUnit, t)}` })}</bdi>}
                </span>
                <bdi className="text-center text-[14px] font-semibold text-ink-2">{fmtQty(l.qtySent, l.item.baseUnit, t)}</bdi>
                <span className="flex items-center gap-1" dir="ltr">
                  <input
                    inputMode="decimal"
                    value={qty[l.id] ?? ""}
                    onChange={(e) => setQty((q) => ({ ...q, [l.id]: e.target.value.replace(/[^\d.,]/g, "") }))}
                    aria-label={pick(l.item, "name", locale)}
                    className="tabular h-10 w-full min-w-0 rounded-control border border-line-strong bg-input text-center text-[15px] font-bold focus:border-season focus:outline-none"
                    data-receipt-qty={l.id}
                  />
                  <span className="w-7 shrink-0 text-[11px] text-ink-4">{t(bigUnit(l.item.baseUnit))}</span>
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </Dialog>
  );
}

/** Receipts counted in by staff that the manager hasn't confirmed: one card each, with "review and confirm". */
export function ReceiptsToConfirm({ rows, canConfirm, showBranch }: { rows: ReceiptTransfer[]; canConfirm: boolean; showBranch: boolean }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const [open, setOpen] = useState<ReceiptTransfer | null>(null);
  if (!rows.length) return null;
  return (
    <section className="flex flex-col gap-2 rounded-tile border border-season-line bg-season-soft/30 p-3.5" data-receipts-to-confirm>
      <div className="flex items-center gap-2">
        <PackageCheck className="size-5 text-season-ink" aria-hidden />
        <h2 className="text-[16px] font-bold">{t(canConfirm ? "tcSection" : "tcSectionOwner")}</h2>
        <span className="rounded-full bg-season px-2 text-[12px] font-bold text-white">{rows.length}</span>
      </div>
      <p className="text-[12.5px] text-ink-3">{t("tcSectionHint")}</p>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
        {rows.map((x, i) => {
          const off = x.lines.filter((l) => l.qtyReceived !== null && Math.abs(l.qtyReceived - l.qtySent) > 1e-6);
          return (
            <motion.div key={x.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.sheet, delay: Math.min(i, 6) * 0.04 }} className="flex items-center gap-3 rounded-card border border-line bg-sheet px-3.5 py-3" data-receipt={x.id}>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-semibold">
                  {pick(x.from, "name", locale)}
                  {showBranch && ` → ${pick(x.to, "name", locale)}`} · <bdi dir="ltr">T-{x.id}</bdi>
                </span>
                <span className="block truncate text-[12px] text-ink-4">
                  {x.receiver?.name ?? "—"} · {timeAgo(x.receivedAt ?? x.sentAt, t, locale)}
                  {off.length > 0 && <span className="font-semibold text-danger-ink"> · {off.map((l) => pick(l.item, "name", locale)).join("، ")}</span>}
                </span>
              </span>
              {canConfirm && (
                <Button size="sm" className="rounded-full px-4" onClick={() => setOpen(x)} data-action="review-receipt">
                  {t("tcReview")}
                </Button>
              )}
            </motion.div>
          );
        })}
      </div>
      {open && <ReceiptDialog transfer={open} mode="confirm" onClose={() => setOpen(null)} />}
    </section>
  );
}
