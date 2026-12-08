"use client";

import { Archive, Trash2 } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";
import { discountAmount } from "@/server/pos-math";
import { AmountPad, filsToText, toFils } from "./amount-pad";
import { useNow } from "./clock";
import { agoText } from "./lib/format";
import { usePosText } from "./lib/i18n";
import type { DiscountRule, HeldTicketRow, TableStatusWire } from "./lib/types";
import { PosModal } from "./overlay";
import { Segmented } from "./segmented";

// ---------------------------------------------------------------------------
// discount

export function DiscountModal({
  open,
  title,
  base,
  current,
  onClose,
  onApply,
}: {
  open: boolean;
  title: string;
  /** The amount the discount applies to (line total, or subtotal after line discounts). */
  base: number;
  current: DiscountRule | null;
  onClose: () => void;
  onApply: (rule: DiscountRule | null) => void;
}) {
  return (
    <PosModal open={open} onClose={onClose} title={title} width={440}>
      {open && <DiscountBody key={title} base={base} current={current} onApply={onApply} />}
    </PosModal>
  );
}

function DiscountBody({ base, current, onApply }: { base: number; current: DiscountRule | null; onApply: (rule: DiscountRule | null) => void }) {
  const { t, money, neg } = usePosText();
  const [kind, setKind] = useState<DiscountRule["kind"]>(current?.kind ?? "percent");
  const [text, setText] = useState(current ? (current.kind === "amount" ? filsToText(current.value) : String(current.value)) : "");
  const value = kind === "amount" ? toFils(text) : Math.min(100, Number(text) || 0);
  const rule: DiscountRule | null = value > 0 ? { kind, value } : null;
  const off = discountAmount(base, rule);
  return (
    <div className="flex flex-col gap-3">
      <Segmented
        label={t("discountTitle")}
        value={kind}
        onChange={(k) => {
          setKind(k);
          setText("");
        }}
        options={[
          { value: "percent", label: t("byPercent") },
          { value: "amount", label: t("byAmount") },
        ]}
      />
      <div className="tabular flex items-baseline justify-between rounded-control border border-line bg-well px-4 py-3">
        <span className="text-3xl font-bold">{kind === "percent" ? `${value}%` : money(value)}</span>
        <span className="text-season-ink">{neg(off)}</span>
      </div>
      {kind === "percent" && (
        <div className="grid grid-cols-5 gap-2">
          {[5, 10, 15, 20, 50].map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setText(String(p))}
              className={cn("h-11 rounded-control border border-line-strong text-sm font-semibold", value === p ? "bg-action-selected" : "bg-key hover:bg-control-hover")}
            >
              {p}%
            </button>
          ))}
        </div>
      )}
      <AmountPad value={text} onChange={(v) => setText(kind === "percent" ? v.replace(".", "").slice(0, 3) : v)} />
      <div className="flex gap-2">
        {current && (
          <button type="button" onClick={() => onApply(null)} className="h-13 flex-1 rounded-full border border-line-strong text-sm font-semibold hover:bg-control">
            {t("removeDiscount")}
          </button>
        )}
        <motion.button
          type="button"
          whileTap={{ scale: 0.97 }}
          disabled={!rule || off <= 0}
          onClick={() => onApply(rule)}
          className="h-13 flex-[1.4] rounded-full bg-action text-base font-bold text-white hover:brightness-110 disabled:opacity-50"
        >
          {t("applyDiscount")}
        </motion.button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// hold

export function HoldModal({ open, onClose, onHold, busy }: { open: boolean; onClose: () => void; onHold: (label: string) => void; busy: boolean }) {
  const { t } = usePosText();
  const [label, setLabel] = useState("");
  useEffect(() => {
    if (open) setLabel("");
  }, [open]);
  return (
    <PosModal open={open} onClose={onClose} title={t("holdTitle")} width={420}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onHold(label.trim());
        }}
        className="flex flex-col gap-3"
      >
        <label htmlFor="hold-label" className="text-sm font-semibold text-ink-2">
          {t("holdName")}
        </label>
        <input
          id="hold-label"
          data-autofocus
          value={label}
          maxLength={60}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={t("holdNamePlaceholder")}
          className="h-12 rounded-control border border-line bg-field-2 px-3.5 text-[15px] text-ink outline-none placeholder:text-ink-3 focus:border-line-strong"
        />
        <button type="submit" disabled={busy} className="flex h-13 items-center justify-center gap-2 rounded-full bg-action text-base font-bold text-white hover:brightness-110 disabled:opacity-60">
          {busy ? <Spinner /> : <Archive className="size-5" aria-hidden />}
          {t("hold")}
        </button>
      </form>
    </PosModal>
  );
}

export function HeldListModal({
  open,
  onClose,
  rows,
  loading,
  onRecall,
  onDiscard,
}: {
  open: boolean;
  onClose: () => void;
  rows: HeldTicketRow[];
  loading: boolean;
  onRecall: (row: HeldTicketRow) => void;
  onDiscard: (row: HeldTicketRow) => void;
}) {
  const { t, money } = usePosText();
  const now = useNow();
  return (
    <PosModal open={open} onClose={onClose} title={t("heldTitle")} width={520}>
      {loading && rows.length === 0 ? (
        <div className="grid h-32 place-items-center text-ink-3">
          <Spinner />
        </div>
      ) : rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-ink-3">{t("noHeld")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          <AnimatePresence initial={false}>
            {rows.map((r, i) => (
              <motion.li
                key={r.id}
                layout
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0, transition: { delay: i * 0.05 } }}
                exit={{ opacity: 0, scale: 0.96 }}
                className="flex items-center gap-3 rounded-card border border-line-2 bg-field-2 px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold">{r.label}</div>
                  <div className="text-xs text-ink-3">
                    {t("itemsN", { count: r.itemsCount })} · {t("heldBy", { name: r.staffName ?? "—", ago: agoText(t, r.createdAt, now) })}
                  </div>
                </div>
                <span className="tabular font-bold">{money(r.total)}</span>
                <button type="button" onClick={() => onDiscard(r)} aria-label={`${t("discard")} ${r.label}`} className="grid size-11 place-items-center rounded-full border border-line-strong text-ink-3 hover:text-danger-ink">
                  <Trash2 className="size-4" aria-hidden />
                </button>
                <button type="button" onClick={() => onRecall(r)} className="min-h-11 rounded-full bg-action px-4 text-sm font-bold text-white hover:brightness-110">
                  {t("recall")}
                </button>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
    </PosModal>
  );
}

// ---------------------------------------------------------------------------
// tables

export function TablePickerModal({
  open,
  onClose,
  tables,
  loading,
  selectedId,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  tables: TableStatusWire[];
  loading: boolean;
  selectedId: number | null;
  onPick: (table: TableStatusWire | null) => void;
}) {
  const { t, money } = usePosText();
  return (
    <PosModal open={open} onClose={onClose} title={t("tablesTitle")} width={640}>
      {loading && tables.length === 0 ? (
        <div className="grid h-32 place-items-center text-ink-3">
          <Spinner />
        </div>
      ) : (
        <>
          {tables.length === 0 ? (
            <p className="py-8 text-center text-sm text-ink-3">{t("noTablesHere")}</p>
          ) : (
            <div className="mb-3 flex items-center gap-4 text-xs font-semibold" data-table-counts>
              <span className="flex items-center gap-1.5 text-ink-2">
                <span className="size-2.5 rounded-full border border-line-strong bg-surface" aria-hidden />
                {t("tablesFreeN", { n: tables.filter((x) => !x.order && !x.occupied).length })}
              </span>
              <span className="flex items-center gap-1.5 text-danger-ink">
                <span className="size-2.5 rounded-full bg-danger" aria-hidden />
                {t("tablesBusyN", { n: tables.filter((x) => x.order || x.occupied).length })}
              </span>
            </div>
          )}
          <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
            {tables.map((tb) => {
              const busy = !!tb.order;
              const taken = busy || tb.occupied;
              const on = tb.id === selectedId;
              return (
                <motion.button
                  key={tb.id}
                  type="button"
                  whileTap={{ scale: 0.95 }}
                  onClick={() => onPick(tb)}
                  data-table={tb.label}
                  data-busy={taken || undefined}
                  className={cn(
                    "relative flex min-h-20 flex-col items-center justify-center gap-1 rounded-card border px-2 py-3 transition-colors",
                    on ? "border-season bg-season text-ink" : taken ? "border-danger/40 bg-danger-soft text-danger-ink" : "border-line-2 bg-surface hover:border-line-strong",
                  )}
                >
                  {taken && !on && <span className="absolute top-2 end-2 size-2.5 rounded-full bg-danger" aria-hidden />}
                  <span className="text-xl font-bold">{tb.label}</span>
                  <span className="tabular text-[11px]">{busy ? t("tableBusy", { amount: money(tb.order!.total) }) : tb.occupied ? t("tableHeld") : t("tableFree")}</span>
                </motion.button>
              );
            })}
          </div>
          {tables.some((x) => x.order) && <p className="mt-3 text-xs text-ink-3">{t("tableHasOrder")}</p>}
        </>
      )}
    </PosModal>
  );
}
