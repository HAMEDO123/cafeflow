"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { formatMoney } from "@/lib/money";
import { dateTimeText } from "./lib/format";
import { usePosText } from "./lib/i18n";
import { orderNumberText } from "./lib/offline";
import type { PosBranch, PosOrderDetail, ReceiptSettings, SalesReport, ShiftSummary } from "./lib/types";

/**
 * 80 mm receipts printed through the browser. The document is rendered into a body-level
 * `.pos-print-root` that is hidden on screen; src/app/pos/pos.css shows only it when printing.
 */
export function usePrinter() {
  const [doc, setDoc] = useState<ReactNode>(null);
  const [nonce, setNonce] = useState(0);
  const print = useCallback((node: ReactNode) => {
    setDoc(node);
    setNonce((n) => n + 1);
  }, []);
  useEffect(() => {
    if (!nonce) return;
    // Let the portal paint before opening the print dialog.
    const id = requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
    return () => cancelAnimationFrame(id);
  }, [nonce]);
  return { print, portal: <PrintPortal>{doc}</PrintPortal> };
}

function PrintPortal({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const el = document.createElement("div");
    el.className = "pos-print-root";
    el.setAttribute("aria-hidden", "true");
    document.body.appendChild(el);
    setHost(el);
    return () => el.remove();
  }, []);
  return host ? createPortal(children, host) : null;
}

const Dash = () => <div className="rc-dash" />;

function Line({ label, value, strong, small }: { label: ReactNode; value: ReactNode; strong?: boolean; small?: boolean }) {
  return (
    <div className={`rc-row${strong ? " rc-strong" : ""}${small ? " rc-small" : ""}`}>
      <span>{label}</span>
      <span className="rc-num">{value}</span>
    </div>
  );
}

function Header({ settings, branch, locale }: { settings: ReceiptSettings; branch: PosBranch; locale: "ar" | "en" }) {
  const lines = (locale === "ar" ? settings.header.ar : settings.header.en).split("\n").filter(Boolean);
  return (
    <div className="rc-center">
      {/* eslint-disable-next-line @next/next/no-img-element -- print output, no optimisation needed */}
      <img src="/cafeflow-icon-512.png" alt="" className="rc-logo" />
      {lines.map((l, i) => (
        <div key={i} className={i === 0 ? "rc-title" : undefined}>
          {l}
        </div>
      ))}
      <div>{locale === "ar" ? branch.nameAr : branch.nameEn}</div>
    </div>
  );
}

function Footer({ settings, locale }: { settings: ReceiptSettings; locale: "ar" | "en" }) {
  const text = locale === "ar" ? settings.footer.ar : settings.footer.en;
  return (
    <div className="rc-center rc-footer">
      {text.split("\n").map((l, i) => (
        <div key={i}>{l}</div>
      ))}
      {settings.whatsapp && <div className="rc-num">WhatsApp {settings.whatsapp}</div>}
    </div>
  );
}

export function ReceiptDoc({ order, settings, branch, cashier }: { order: PosOrderDetail; settings: ReceiptSettings; branch: PosBranch; cashier: string }) {
  const { t, locale, name, dir, neg } = usePosText();
  const m = (f: number) => formatMoney(f, locale);
  const lineDisc = new Map((order.discountBreakdown?.lines ?? []).map((l) => [l.itemId, l.amount]));
  const items = order.items.filter((i) => i.status !== "void");
  const refundedItems = order.items.filter((i) => i.status === "void" && i.voidReason === "refunded");
  const due = Math.max(0, order.total - (order.paidTotal - order.refundedTotal));
  return (
    <div className="rc" dir={dir} lang={locale}>
      <Header settings={settings} branch={branch} locale={locale} />
      <Dash />
      {order.deliveryApp && (
        <div className="rc-center rc-big" style={{ fontSize: "1.6em" }} data-receipt-app>
          {t(order.deliveryApp)} #{order.externalRef}
        </div>
      )}
      {order.driveNumber !== null && (
        <div className="rc-center rc-big" style={{ fontSize: "1.9em" }}>
          {t("receiptDrive", { n: order.driveNumber })}
        </div>
      )}
      {order.carInfo && <div className="rc-center">{order.carInfo}</div>}
      <div className="rc-center rc-big">{t("receiptOrder", { number: orderNumberText(order) })}</div>
      {order.offline && <div className="rc-center rc-small">{t("receiptOffline", { number: order.offline.number })}</div>}
      {order.guestName && <div className="rc-center rc-big">{t("receiptFor", { name: order.guestName })}</div>}
      <Line label={order.driveNumber !== null ? t("drive") : order.deliveryApp ? t(order.deliveryApp) : order.type === "pickup" ? t("pickup") : order.tableLabel ? t("receiptTable", { label: order.tableLabel }) : t(order.type === "dine_in" ? "dineIn" : "receiptTakeaway")} value={<bdi dir="ltr">{dateTimeText(order.createdAt)}</bdi>} small />
      <Line label={t("receiptCashier")} value={cashier} small />
      {order.note && (
        <div className="rc-note" data-receipt-note>
          {t("guestNote")}: <bdi>{order.note}</bdi>
        </div>
      )}
      <Dash />
      {items.map((i) => {
        const meta = [i.size ? name(i.size) : "", ...i.options.filter((o) => o.price > 0).map((o) => name(o)), i.note ?? ""].filter(Boolean).join(" · ");
        const d = lineDisc.get(i.id) ?? 0;
        return (
          <div key={i.id} className="rc-item">
            <Line label={`${i.qty}× ${name(i)}`} value={m(i.total)} />
            {meta && <div className="rc-meta">{meta}</div>}
            {d > 0 && <Line label={t("discountLine")} value={neg(d)} small />}
          </div>
        );
      })}
      <Dash />
      {order.discount > 0 && (
        <>
          <Line label={t("subtotal")} value={m(order.subtotal)} />
          {order.discountBreakdown?.orderDiscount && order.discountBreakdown.orderDiscount.amount > 0 && (
            <Line
              label={`${t("discountOrder")}${order.discountBreakdown.orderDiscount.kind === "percent" ? ` ${order.discountBreakdown.orderDiscount.value}%` : ""}`}
              value={neg(order.discountBreakdown.orderDiscount.amount)}
            />
          )}
          <Line label={t("discount")} value={neg(order.discount)} />
        </>
      )}
      <Line label={t("total")} value={m(order.total)} strong />
      <Line label={t("receiptTaxLine", { rate: settings.taxRate })} value={m(order.tax)} small />
      {order.payments.length > 0 && <Dash />}
      {order.payments.map((p) => (
        <div key={p.id}>
          <Line label={t(p.method === "online" ? "payOnline" : p.method)} value={m(p.amount)} />
          {p.method === "cash" && p.change > 0 && (
            <>
              <Line label={t("receiptPaid")} value={m(p.tendered)} small />
              <Line label={t("receiptChange")} value={m(p.change)} small />
            </>
          )}
        </div>
      ))}
      {order.refunds.length > 0 && (
        <>
          <Dash />
          {refundedItems.map((i) => (
            <Line key={i.id} label={`${t("receiptRefund")}: ${i.qty}× ${name(i)}`} value={neg(i.total)} small />
          ))}
          {order.refunds.map((r) => (
            <Line key={r.id} label={`${t("receiptRefund")}${r.reason ? ` · ${r.reason}` : ""}`} value={neg(r.amount)} />
          ))}
        </>
      )}
      {due > 0 && <Line label={t("receiptDue")} value={m(due)} strong />}
      <Dash />
      <Footer settings={settings} locale={locale} />
    </div>
  );
}

export function ShiftReportDoc({
  kind,
  summary,
  report,
  settings,
  branch,
  cashier,
}: {
  kind: "X" | "Z";
  summary: ShiftSummary;
  report?: SalesReport | null;
  settings: ReceiptSettings;
  branch: PosBranch;
  cashier: string;
}) {
  const { t, locale, name, dir, neg } = usePosText();
  const m = (f: number) => formatMoney(f, locale);
  const s = summary.shift;
  return (
    <div className="rc" dir={dir} lang={locale}>
      <Header settings={settings} branch={branch} locale={locale} />
      <Dash />
      <div className="rc-center rc-big">{kind === "Z" ? t("zReport") : t("xReport")}</div>
      {s.kind === "drive" && <div className="rc-center">{t("drawerDrive")}</div>}
      <Line label={t("cashier")} value={cashier} small />
      <Line label={t("openedAt")} value={<bdi dir="ltr">{dateTimeText(s.openedAt)}</bdi>} small />
      {s.closedAt && <Line label={t("closedAt")} value={<bdi dir="ltr">{dateTimeText(s.closedAt)}</bdi>} small />}
      <Dash />
      <Line label={t("openingCash")} value={m(s.openingCash)} />
      <Line label={t("cashSales")} value={m(summary.byMethod.cash)} />
      <Line label={t("cashRefunds")} value={neg(summary.refundsByMethod.cash)} />
      <Line label={t("expectedCash")} value={m(summary.expectedCash)} strong />
      {s.countedCash != null && (
        <>
          <Line label={t("countedCash")} value={m(s.countedCash)} />
          <Line label={t("difference")} value={(summary.difference ?? 0) < 0 ? neg(summary.difference ?? 0) : m(summary.difference ?? 0)} strong />
        </>
      )}
      <Dash />
      <Line label={t("cardSales")} value={m(summary.byMethod.card)} />
      {summary.refundsByMethod.card > 0 && <Line label={t("cardRefunds")} value={neg(summary.refundsByMethod.card)} small />}
      <Line label={t("cliqSales")} value={m(summary.byMethod.cliq)} />
      {summary.refundsByMethod.cliq > 0 && <Line label={t("cliqRefunds")} value={neg(summary.refundsByMethod.cliq)} small />}
      <Line label={t("paymentsCount")} value={summary.paymentsCount} small />
      <Line label={t("ordersCount")} value={summary.ordersCount} small />
      {report && (
        <>
          <Dash />
          <div className="rc-center rc-strong">{t("reportsTitle")}</div>
          <Line label={t("sales")} value={m(report.summary.sales)} />
          <Line label={t("orders")} value={report.summary.orders} />
          <Line label={t("discounts")} value={m(report.summary.discount)} />
          <Line label={t("tax")} value={m(report.summary.tax)} />
          <Line label={t("refunded")} value={m(report.summary.refunded)} />
          {report.byCategory.slice(0, 12).map((c) => (
            <Line key={`${c.categoryId}`} label={`${name(c)} (${c.qty})`} value={m(c.sales)} small />
          ))}
        </>
      )}
      <Dash />
      <div className="rc-center rc-small"><bdi dir="ltr">{dateTimeText(new Date())}</bdi></div>
    </div>
  );
}

/** The branch's sales for one business day: exactly what the cashier sees in the reports view (no stock data). */
export function DayReportDoc({ report, settings, branch, cashier }: { report: SalesReport; settings: ReceiptSettings; branch: PosBranch; cashier: string }) {
  const { t, locale, name, dir, neg } = usePosText();
  const m = (f: number) => formatMoney(f, locale);
  const s = report.summary;
  return (
    <div className="rc" dir={dir} lang={locale} data-report="pos-day">
      <Header settings={settings} branch={branch} locale={locale} />
      <Dash />
      <div className="rc-center rc-big">{t("dayReport")}</div>
      <Line label={t("date")} value={<bdi dir="ltr">{report.from}</bdi>} small />
      <Line label={t("receiptCashier")} value={cashier} small />
      <Dash />
      <Line label={t("sales")} value={m(s.sales)} strong />
      <Line label={t("orders")} value={s.orders} />
      <Line label={t("averageOrder")} value={m(s.averageOrder)} />
      <Line label={t("discounts")} value={m(s.discount)} />
      <Line label={t("tax")} value={m(s.tax)} />
      <Line label={t("collected")} value={m(s.collected - s.refunded)} />
      <Line label={t("refunded")} value={s.refunded > 0 ? neg(s.refunded) : m(0)} />
      <Dash />
      <div className="rc-center rc-strong">{t("byMethod")}</div>
      {report.byMethod.filter((x) => x.method !== "online" || x.payments > 0).map((x) => (
        <div key={x.method}>
          <Line label={`${t(x.method === "online" ? "payOnline" : x.method)} (${x.payments})`} value={m(x.amount)} />
          {x.refunded > 0 && <Line label={t("refunded")} value={neg(x.refunded)} small />}
        </div>
      ))}
      {report.byCategory.length > 0 && (
        <>
          <Dash />
          <div className="rc-center rc-strong">{t("byCategory")}</div>
          {report.byCategory.map((c) => (
            <Line key={`${c.categoryId}`} label={`${name(c)} (${c.qty})`} value={m(c.sales)} small />
          ))}
        </>
      )}
      {report.topItems.length > 0 && (
        <>
          <Dash />
          <div className="rc-center rc-strong">{t("topItems")}</div>
          {report.topItems.map((it, i) => (
            <Line key={`${it.productId}-${i}`} label={`${it.qty}× ${name(it)}`} value={m(it.sales)} small />
          ))}
        </>
      )}
      <Dash />
      <div className="rc-center rc-small"><bdi dir="ltr">{dateTimeText(new Date())}</bdi></div>
    </div>
  );
}
