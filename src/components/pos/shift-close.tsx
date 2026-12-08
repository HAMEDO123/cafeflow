"use client";

import { CloudOff, LogOut, Printer } from "@/components/ui/icons";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { AmountPad, toFils } from "./amount-pad";
import { usePosText } from "./lib/i18n";
import { flushQueue, isSale, type OfflineOp } from "./lib/offline";
import type { ShiftSummary } from "./lib/types";
import { PosModal } from "./overlay";

/** Close shift: summary, counted cash vs expected, then the Z result (print + log out). */
export function ShiftCloseModal({
  open,
  onClose,
  onPrintZ,
  onFinished,
  offlineWaiting = [],
}: {
  open: boolean;
  /** This cashier's sales still kept on the device (not uploaded yet). */
  offlineWaiting?: OfflineOp[];
  onClose: () => void;
  onPrintZ: (summary: ShiftSummary) => void;
  onFinished: () => void;
}) {
  const { t } = usePosText();
  const [closed, setClosed] = useState<ShiftSummary | null>(null);
  useEffect(() => {
    if (open) setClosed(null);
  }, [open]);
  return (
    <PosModal open={open} onClose={onClose} dismissible={!closed} title={closed ? t("zReport") : t("closeShiftTitle")} width={560}>
      {open && !closed && <CloseForm onClosed={setClosed} offlineWaiting={offlineWaiting} />}
      {closed && <ZResult summary={closed} onPrint={() => onPrintZ(closed)} onFinish={onFinished} />}
    </PosModal>
  );
}

function CloseForm({ onClosed, offlineWaiting }: { onClosed: (s: ShiftSummary) => void; offlineWaiting: OfflineOp[] }) {
  const { t, money, neg, err } = usePosText();
  const toast = useToast();
  const [summary, setSummary] = useState<ShiftSummary | null>(null);
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Upload what the till kept offline first, so the expected cash includes it.
    flushQueue()
      .catch(() => undefined)
      .then(() => api<{ shift: unknown; summary?: ShiftSummary }>("/api/shifts", { app: "pos" }))
      .then((r) => setSummary(r.summary ?? null))
      .catch((e) => toast.error(err(e)));
  }, [toast, err]);
  // Cash still to upload: offline cash sales, less refunds given back (counted as cash here; the server knows the exact way)
  const offlineCash = offlineWaiting.reduce((sum, s) => sum + (isSale(s) ? (s.payment.method === "cash" ? s.total : 0) : -s.total), 0);

  if (!summary) {
    return (
      <div className="grid h-40 place-items-center text-ink-3">
        <Spinner />
      </div>
    );
  }
  const countedFils = toFils(counted);
  const diff = countedFils - summary.expectedCash;

  const submit = async () => {
    setBusy(true);
    try {
      onClosed(await api<ShiftSummary>(`/api/shifts/${summary.shift.id}/close`, { body: { countedCash: countedFils, note: note.trim() || null }, app: "pos" }));
    } catch (e) {
      toast.error(err(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-2 gap-5">
      {offlineWaiting.length > 0 && (
        <div role="status" data-offline-shift className="col-span-2 flex items-start gap-2 rounded-control bg-warning-soft px-3 py-2.5 text-[13px] font-semibold text-warning">
          <CloudOff className="mt-px size-4 shrink-0" aria-hidden />
          <span>{t("offlineShiftWait", { n: offlineWaiting.length, amount: money(offlineCash) })}</span>
        </div>
      )}
      <div className="tabular flex flex-col gap-1.5 text-sm">
        <Row k={t("openingCash")} v={money(summary.shift.openingCash)} />
        <Row k={t("cashSales")} v={money(summary.byMethod.cash)} />
        <Row k={t("cashRefunds")} v={neg(summary.refundsByMethod.cash)} />
        <Row k={t("expectedCash")} v={money(summary.expectedCash)} strong />
        <div className="my-1 border-t border-line" />
        <Row k={t("cardSales")} v={money(summary.byMethod.card)} />
        <Row k={t("cliqSales")} v={money(summary.byMethod.cliq)} />
        <Row k={t("paymentsCount")} v={String(summary.paymentsCount)} />
        <Row k={t("ordersCount")} v={String(summary.ordersCount)} />
        <label htmlFor="shift-note" className="mt-3 text-xs text-ink-3">
          {t("shiftNote")}
        </label>
        <textarea
          id="shift-note"
          rows={2}
          value={note}
          maxLength={300}
          onChange={(e) => setNote(e.target.value)}
          className="rounded-control border border-line bg-field-2 px-3 py-2 text-sm outline-none focus:border-line-strong"
        />
      </div>
      <div className="flex flex-col gap-2">
        <div className="rounded-control border border-line bg-well px-4 py-2.5 text-center">
          <div className="text-xs text-ink-3">{t("countedCash")}</div>
          <div className="tabular text-3xl font-bold">{money(countedFils)}</div>
          <div className={cn("tabular text-sm font-semibold", diff === 0 ? "text-success-ink" : diff < 0 ? "text-danger-ink" : "text-warning")}>
            {t("difference")}: {diff === 0 ? t("balanced") : diff < 0 ? t("shortBy", { amount: money(-diff) }) : t("overBy", { amount: money(diff) })}
          </div>
        </div>
        <AmountPad value={counted} onChange={setCounted} />
        <motion.button
          type="button"
          whileTap={{ scale: 0.97 }}
          disabled={busy}
          onClick={submit}
          className="flex h-13 items-center justify-center gap-2 rounded-full bg-season text-base font-bold text-white hover:brightness-110 disabled:opacity-60"
        >
          {busy && <Spinner />}
          {t("confirmClose")}
        </motion.button>
      </div>
    </div>
  );
}

function ZResult({ summary, onPrint, onFinish }: { summary: ShiftSummary; onPrint: () => void; onFinish: () => void }) {
  const { t, money, neg } = usePosText();
  const diff = summary.difference ?? 0;
  return (
    <div className="flex flex-col items-center text-center">
      <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="text-sm text-ink-3">
        {t("shiftClosed")}
      </motion.div>
      <div className={cn("tabular mt-1 text-4xl font-bold", diff === 0 ? "text-success-ink" : diff < 0 ? "text-danger-ink" : "text-warning")}>
        {diff === 0 ? t("balanced") : diff < 0 ? t("shortBy", { amount: money(-diff) }) : t("overBy", { amount: money(diff) })}
      </div>
      <div className="tabular mt-4 grid w-full grid-cols-3 gap-2 text-sm">
        <Stat k={t("expectedCash")} v={money(summary.expectedCash)} />
        <Stat k={t("countedCash")} v={money(summary.shift.countedCash ?? 0)} />
        <Stat k={t("difference")} v={diff < 0 ? neg(diff) : money(diff)} />
        <Stat k={t("cashSales")} v={money(summary.byMethod.cash)} />
        <Stat k={t("cardSales")} v={money(summary.byMethod.card)} />
        <Stat k={t("cliqSales")} v={money(summary.byMethod.cliq)} />
      </div>
      <div className="mt-5 flex w-full gap-2">
        <button type="button" onClick={onPrint} className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full border border-line-strong text-sm font-semibold hover:bg-control">
          <Printer className="size-4" aria-hidden />
          {t("printReport")}
        </button>
        <button type="button" onClick={onFinish} className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-action text-sm font-bold text-white hover:brightness-110">
          <LogOut className="size-4" aria-hidden />
          {t("finishAndLogout")}
        </button>
      </div>
    </div>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between", strong && "text-base font-bold")}>
      <span className={strong ? undefined : "text-ink-2"}>{k}</span>
      <span>{v}</span>
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="rounded-control border border-line bg-surface px-3 py-2">
      <div className="text-[11px] text-ink-3">{k}</div>
      <div className="font-bold">{v}</div>
    </div>
  );
}
