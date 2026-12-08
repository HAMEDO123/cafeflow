"use client";

import { LockKeyhole, Printer, RefreshCw } from "@/components/ui/icons";
import { motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fadeUp, stagger } from "@/lib/motion";
import { businessDateClient, timeText } from "./lib/format";
import { usePosText } from "./lib/i18n";
import type { PaymentMethod, SalesReport, ShiftSummary } from "./lib/types";

export type PosReportWire = { report: SalesReport; shift: ShiftSummary | null };

const METHOD_COLOR: Record<PaymentMethod, string> = { cash: "bg-action", card: "bg-info", cliq: "bg-season", online: "bg-ink-3", app: "bg-warning" };

export function ReportsView({
  refreshKey,
  onPrintX,
  onPrintDay,
  onCloseShift,
}: {
  refreshKey: number;
  onPrintX: (data: PosReportWire) => void;
  onPrintDay: (data: PosReportWire) => void;
  onCloseShift: () => void;
}) {
  const { t, money, neg, name, locale, err } = usePosText();
  const toast = useToast();
  const [date, setDate] = useState(() => businessDateClient());
  const [data, setData] = useState<PosReportWire | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api<PosReportWire>(`/api/pos/reports?date=${date}`, { app: "pos" }));
    } catch (e) {
      toast.error(err(e));
    } finally {
      setLoading(false);
    }
  }, [date, toast, err]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (!data) {
    return (
      <div className="grid flex-1 place-items-center text-ink-3">
        <Spinner />
      </div>
    );
  }
  const r = data.report;
  const methodMax = Math.max(1, ...r.byMethod.map((m) => m.amount));
  const catMax = Math.max(1, ...r.byCategory.map((c) => c.sales));
  const hours = r.byHour.filter((h) => h.hour >= 6 || h.orders > 0);
  const hourMax = Math.max(1, ...hours.map((h) => h.sales));
  const shift = data.shift;

  const stats: [string, string][] = [
    [t("sales"), money(r.summary.sales)],
    [t("orders"), String(r.summary.orders)],
    [t("averageOrder"), money(r.summary.averageOrder)],
    [t("collected"), money(r.summary.collected - r.summary.refunded)],
    [t("refunded"), money(r.summary.refunded)],
    [t("discounts"), money(r.summary.discount)],
    [t("tax"), money(r.summary.tax)],
  ];

  return (
    <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto p-5">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="flex-1 text-xl font-bold">{t("reportsTitle")}</h1>
          <label className="sr-only" htmlFor="report-date">
            {t("date")}
          </label>
          <input
            id="report-date"
            type="date"
            value={date}
            max={businessDateClient()}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            className="h-11 rounded-control border border-line-strong bg-field px-2 text-sm"
          />
          <button type="button" onClick={load} aria-label={t("refresh")} className="grid size-11 place-items-center rounded-full border border-line-strong hover:bg-control">
            <RefreshCw className={cn("size-4", loading && "animate-spin")} aria-hidden />
          </button>
          {/* off until the chosen day has loaded, so the paper never shows another day */}
          <button
            type="button"
            data-action="print-day"
            disabled={loading || r.from !== date}
            onClick={() => onPrintDay(data)}
            className="flex min-h-11 items-center gap-2 rounded-full border border-line-strong px-4 text-sm font-semibold hover:bg-control disabled:opacity-50"
          >
            <Printer className="size-4" aria-hidden />
            {t("printDayReport")}
          </button>
        </div>

        <motion.div variants={stagger(0.04)} initial="hidden" animate="show" className="grid grid-cols-4 gap-3 xl:grid-cols-7">
          {stats.map(([label, value]) => (
            <motion.div key={label} variants={fadeUp} className="rounded-tile border border-line bg-surface px-4 py-3">
              <div className="text-xs text-ink-3">{label}</div>
              <div className="tabular mt-1 text-xl font-bold">{value}</div>
            </motion.div>
          ))}
        </motion.div>

        <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
          <Card title={t("byMethod")}>
            {r.byMethod.filter((m) => (m.method !== "online" && m.method !== "app") || m.payments > 0).map((m) => (
              <div key={m.method} className="py-1.5">
                <div className="tabular flex justify-between text-sm">
                  <span className="font-semibold">
                    {t(m.method === "online" ? "payOnline" : m.method)} <span className="text-xs font-normal text-ink-3">· {m.payments}</span>
                  </span>
                  <span>
                    {money(m.amount)}
                    {m.refunded > 0 && <span className="ms-2 text-xs text-danger-ink">{neg(m.refunded)}</span>}
                  </span>
                </div>
                <Bar value={m.amount} max={methodMax} className={METHOD_COLOR[m.method]} />
              </div>
            ))}
          </Card>

          <Card
            title={t("currentShift")}
            action={
              shift && (
                <div className="flex gap-2">
                  <button type="button" onClick={() => onPrintX(data)} className="flex min-h-10 items-center gap-1.5 rounded-full border border-line-strong px-3 text-xs font-semibold hover:bg-control">
                    <Printer className="size-3.5" aria-hidden />
                    {t("xReport")}
                  </button>
                  <button type="button" onClick={onCloseShift} className="flex min-h-10 items-center gap-1.5 rounded-full bg-season px-3 text-xs font-bold text-white hover:brightness-110">
                    <LockKeyhole className="size-3.5" aria-hidden />
                    {t("closeShift")}
                  </button>
                </div>
              )
            }
          >
            {!shift ? (
              <p className="py-4 text-sm text-ink-3">{t("noShift")}</p>
            ) : (
              <div className="tabular flex flex-col gap-1 text-sm">
                <KV k={t("openedAt")} v={timeText(shift.shift.openedAt, locale)} />
                <KV k={t("openingCash")} v={money(shift.shift.openingCash)} />
                <KV k={t("cashSales")} v={money(shift.byMethod.cash)} />
                <KV k={t("cardSales")} v={money(shift.byMethod.card)} />
                <KV k={t("cliqSales")} v={money(shift.byMethod.cliq)} />
                {shift.refundsByMethod.card > 0 && <KV k={t("cardRefunds")} v={neg(shift.refundsByMethod.card)} />}
                {shift.refundsByMethod.cliq > 0 && <KV k={t("cliqRefunds")} v={neg(shift.refundsByMethod.cliq)} />}
                <KV k={t("cashRefunds")} v={neg(shift.refundsByMethod.cash)} />
                <KV k={t("expectedCash")} v={money(shift.expectedCash)} strong />
                <KV k={t("paymentsCount")} v={String(shift.paymentsCount)} />
              </div>
            )}
          </Card>

          <Card title={t("byCategory")}>
            {r.byCategory.length === 0 && <p className="py-4 text-sm text-ink-3">{t("noSales")}</p>}
            {r.byCategory.map((c) => (
              <div key={`${c.categoryId}`} className="py-1.5">
                <div className="tabular flex justify-between gap-3 text-sm">
                  <span className="truncate">
                    {name(c)} <span className="text-xs text-ink-3">· {t("qtyN", { n: c.qty })}</span>
                  </span>
                  <span>{money(c.sales)}</span>
                </div>
                <Bar value={c.sales} max={catMax} className="bg-season" />
              </div>
            ))}
          </Card>

          <Card title={t("topItems")}>
            {r.topItems.length === 0 && <p className="py-4 text-sm text-ink-3">{t("noSales")}</p>}
            <ol className="flex flex-col">
              {r.topItems.map((it, i) => (
                <li key={`${it.productId}-${i}`} className="tabular flex items-center gap-3 border-b border-line py-2 text-sm last:border-0">
                  <span className="grid size-7 place-items-center rounded-full bg-control text-xs font-bold">{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate">{name(it)}</span>
                  <span className="text-ink-3">{t("qtyN", { n: it.qty })}</span>
                  <span className="w-24 text-end font-semibold">{money(it.sales)}</span>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <Card title={t("byHour")}>
          {r.summary.orders === 0 ? (
            <p className="py-8 text-center text-sm text-ink-3">{t("noSales")}</p>
          ) : (
            <div className="flex h-36 gap-1" dir="ltr">
              {hours.map((h) => (
                <div key={h.hour} className="flex h-full flex-1 flex-col items-center gap-1" title={`${h.hour}:00 · ${money(h.sales)} · ${h.orders}`}>
                  {/* bar area takes the column's height minus the label, so % heights resolve */}
                  <div className="flex min-h-0 w-full flex-1 items-end">
                    <motion.div
                      initial={{ scaleY: 0 }}
                      animate={{ scaleY: 1 }}
                      style={{ height: `${Math.max(3, (h.sales / hourMax) * 100)}%`, transformOrigin: "bottom" }}
                      className={cn("w-full rounded-t-sm", h.sales ? "bg-season" : "bg-control")}
                    />
                  </div>
                  <span className="tabular text-[10px] text-ink-3">{h.hour}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function Card({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-tile border border-line bg-surface px-4 py-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function KV({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between", strong && "text-base font-bold")}>
      <span className={strong ? undefined : "text-ink-2"}>{k}</span>
      <span>{v}</span>
    </div>
  );
}

function Bar({ value, max, className }: { value: number; max: number; className: string }) {
  const { dir } = usePosText();
  return (
    <div className="mt-1 h-2 overflow-hidden rounded-full bg-control">
      <motion.div
        initial={{ scaleX: 0 }}
        animate={{ scaleX: value / max }}
        transition={{ type: "spring", stiffness: 200, damping: 30 }}
        style={{ transformOrigin: dir === "rtl" ? "right" : "left" }}
        className={cn("h-full w-full rounded-full", className)}
      />
    </div>
  );
}
