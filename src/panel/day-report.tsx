import Link from "next/link";
import type { ReactNode } from "react";
import { DateSelect } from "@/components/admin/branch-select";
import { PrintButton } from "@/components/admin/print-button";
import { fmtQty } from "@/components/inventory/format";
import { adminDict } from "@/i18n/dictionaries/admin";
import { invDict } from "@/i18n/dictionaries/inventory";
import { pick } from "@/i18n/config";
import { getLocale, getT } from "@/i18n/server";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { requirePanel, type Panel } from "@/server/admin-auth";
import { dayStock } from "@/server/day-report";
import { listBranches } from "@/server/menu";
import { salesBreakdown, salesReport } from "@/server/reports";
import { businessDate, TIME_ZONE } from "@/server/time";

type Search = Promise<{ date?: string; branch?: string; paper?: string }>;

/**
 * Printable end-of-day report for one branch: sales (totals, payment methods, cashiers,
 * categories, top items) and the day's stock activity. Works on A4 or an 80 mm receipt printer
 * (?paper=80). A manager always gets their own branch.
 */
export async function DayReportPage({ panel, searchParams }: { panel: Panel; searchParams: Search }) {
  const sp = await searchParams;
  const session = await requirePanel(panel);
  const [t, ti, locale, branches] = await Promise.all([getT(adminDict), getT(invDict), getLocale(), listBranches({ includeKitchen: true })]);
  const today = businessDate();
  const date = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) && sp.date <= today ? sp.date : today;
  const branchId = session.branchId ?? branches.find((b) => String(b.id) === sp.branch)?.id ?? null;
  const branch = branches.find((b) => b.id === branchId) ?? null;
  const narrow = sp.paper === "80";
  const backHref = `/${panel}/reports`;

  const [report, extra, stock] = await Promise.all([salesReport({ branchId, from: date, to: date, topLimit: 10 }), salesBreakdown({ branchId, from: date, to: date }), dayStock(branchId, date)]);
  const money = (fils: number) => formatMoney(fils, locale);
  const s = report.summary;
  const time = new Intl.DateTimeFormat(locale === "ar" ? "ar-JO" : "en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TIME_ZONE });
  const longDate = new Intl.DateTimeFormat(locale === "ar" ? "ar-JO" : "en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
  const nm = (ar: string, en: string) => (locale === "ar" ? ar : en);
  const methodLabel = { cash: t("methodCash"), card: t("methodCard"), cliq: t("methodCliq"), online: t("methodOnline"), app: t("methodApp") } as const;
  const wasteTotal = stock.waste.reduce((a, w) => a + w.valueFils, 0);
  const query = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ date: sp.date ?? null, branch: sp.branch ?? null, paper: sp.paper ?? null, ...patch })) if (v) p.set(k, v);
    return `?${p.toString()}`;
  };

  return (
    <div className="min-h-dvh bg-bg py-6 print:bg-white print:py-0">
      <style>{`
        @page { size: ${narrow ? "80mm auto" : "A4"}; margin: ${narrow ? "3mm" : "12mm"}; }
        @media print { html, body { background: #fff !important; } }
      `}</style>

      <div className="mx-auto mb-5 flex max-w-[190mm] flex-wrap items-center gap-2 px-4 print:hidden">
        <Link href={backHref} className="flex min-h-11 items-center rounded-full border border-line-strong px-4 text-sm text-ink-2 hover:text-ink">
          {t("drBack")}
        </Link>
        <DateSelect value={date} max={today} />
        <div className="flex overflow-hidden rounded-full border border-line-strong text-sm">
          <Link href={query({ paper: null })} aria-current={!narrow} className={cn("flex min-h-11 items-center px-4", !narrow ? "bg-season-soft font-semibold text-season-ink" : "text-ink-2")}>
            {t("paperA4")}
          </Link>
          <Link href={query({ paper: "80" })} aria-current={narrow} className={cn("flex min-h-11 items-center px-4", narrow ? "bg-season-soft font-semibold text-season-ink" : "text-ink-2")}>
            {t("paper80")}
          </Link>
        </div>
        <div className="flex-1" />
        <PrintButton />
      </div>

      <article
        data-report="day"
        className={cn(
          "mx-auto bg-white text-black shadow-pop print:shadow-none",
          narrow ? "w-[74mm] px-[2mm] py-[4mm] text-[9.5pt] print:w-full print:p-0" : "w-full max-w-[190mm] px-[5mm] py-[8mm] text-[10.5pt] sm:px-[12mm] sm:py-[12mm] print:w-full print:max-w-none print:p-0",
        )}
      >
        <header className="mb-3 flex items-center gap-3 border-b-2 border-black pb-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- print output */}
          <img src="/cafeflow-icon-512.png" alt="" className={narrow ? "size-[12mm] rounded-[2mm]" : "size-[16mm] rounded-[3mm]"} />
          <div className="min-w-0 flex-1">
            <h1 className={cn("font-bold", narrow ? "text-[13pt]" : "text-[17pt]")}>
              {t("dayReport")} · {branch ? pick(branch, "name", locale) : t("allBranches")}
            </h1>
            <p>{longDate}</p>
            <p className="text-[8pt] text-neutral-600">{t("drPrintedAt", { at: time.format(new Date()), name: session.name })}</p>
          </div>
        </header>

        <Section title={t("drSales")}>
          <div className={cn("grid gap-x-6", narrow ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2 print:grid-cols-2")}>
            <KV k={t("sales")} v={money(s.sales)} strong />
            <KV k={t("orders")} v={String(s.orders)} />
            <KV k={t("averageOrder")} v={money(s.averageOrder)} />
            <KV k={t("discounts")} v={money(s.discount)} />
            <KV k={t("taxIncludedAmount", { amount: "" }).trim()} v={money(s.tax)} />
            <KV k={t("netOfTax")} v={money(s.netOfTax)} />
            <KV k={t("collected")} v={money(s.collected - s.refunded)} />
            <KV k={t("refunded", { amount: "" }).trim()} v={money(s.refunded)} />
            {report.bySource.map((b) => (
              <KV key={b.source} k={`${b.source === "qr" ? t("sourceQr") : t("sourcePos")} (${b.orders})`} v={money(b.sales)} />
            ))}
            {report.drive.orders > 0 && <KV k={`${t("ofDrive")} (${report.drive.orders})`} v={money(report.drive.sales)} />}
          </div>
        </Section>

        <div className={cn("grid gap-x-6", narrow ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2 print:grid-cols-2")}>
          <Section title={t("byMethod")}>
            {report.byMethod.filter((m) => (m.method !== "online" && m.method !== "app") || m.payments > 0).map((m) => (
              <KV key={m.method} k={`${methodLabel[m.method]} (${m.payments})`} v={money(m.amount - m.refunded)} />
            ))}
            {report.byMethod.some((m) => (m.tips ?? 0) > 0) && <KV k={t("tipsOnline")} v={money(report.byMethod.reduce((a, m) => a + (m.tips ?? 0), 0))} />}
          </Section>
          <Section title={t("byCashier")}>
            {extra.byCashier.length === 0 ? <None t={t} /> : extra.byCashier.map((c) => <KV key={`${c.staffId ?? "x"}-${c.drive}`} k={`${c.name ?? t("unknownStaff")}${c.drive ? ` · ${t("atDriveTill")}` : ""} (${c.payments})`} v={money(c.amount)} />)}
          </Section>
          {extra.voids.length > 0 && (
            <Section title={t("voids")}>
              {extra.voids.map((v) => (
                <KV key={v.staffId ?? "x"} k={`${v.name ?? t("unknownStaff")} (${v.n})`} v={money(v.amount)} />
              ))}
            </Section>
          )}
          <Section title={t("byCategory")}>
            {report.byCategory.length === 0 ? <None t={t} /> : report.byCategory.map((c) => <KV key={c.categoryId ?? "x"} k={`${pick(c, "name", locale)} ×${c.qty}`} v={money(c.sales)} />)}
          </Section>
          <Section title={t("topItems")}>
            {report.topItems.length === 0 ? <None t={t} /> : report.topItems.map((it, i) => <KV key={`${it.productId}-${i}`} k={`${i + 1}. ${pick(it, "name", locale)} ×${it.qty}`} v={money(it.sales)} />)}
          </Section>
        </div>

        <Section title={t("drCounts")}>
          {stock.counts.length === 0 ? (
            <None t={t} />
          ) : (
            stock.counts.map((c) => (
              <KV
                key={c.id}
                k={`${time.format(new Date(c.at))} · ${nm(c.location, c.locationEn)} · ${c.staff ?? "—"}`}
                v={`${t(`cs_${c.status}`)} · ${t("drItems", { n: c.lines })}${c.off ? ` · ${t("drOff", { n: c.off })}` : ""}${c.status !== "submitted" ? ` · ${money(c.varianceFils)}` : ""}`}
              />
            ))
          )}
        </Section>

        <div className={cn("grid gap-x-6", narrow ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2 print:grid-cols-2")}>
          <Section title={t("drReceived")}>
            {stock.received.length === 0 ? (
              <None t={t} />
            ) : (
              stock.received.map((r) => (
                <KV key={r.id} k={`${time.format(new Date(r.at))} · ${t("drFrom", { name: nm(r.from, r.fromEn) })}`} v={`${t("drItems", { n: r.lines })}${r.short ? ` · ${t("drShort", { n: r.short })}` : ""}`} />
              ))
            )}
          </Section>
          <Section title={t("drSent")}>
            {stock.sent.length === 0 ? (
              <None t={t} />
            ) : (
              stock.sent.map((r) => <KV key={r.id} k={`${time.format(new Date(r.at))} · ${t("drTo", { name: nm(r.to, r.toEn) })}`} v={`${t("drItems", { n: r.lines })} · ${t(`ts_${r.status}`)}`} />)
            )}
          </Section>
          {stock.receipts.length > 0 && (
            <Section title={t("drReceipts")}>
              {stock.receipts.map((r) => (
                <KV key={r.id} k={`${time.format(new Date(r.at))} · ${r.supplier ?? "—"}${r.invoiceNo ? ` #${r.invoiceNo}` : ""}`} v={`${t("drItems", { n: r.lines })} · ${money(r.totalFils)}`} />
              ))}
            </Section>
          )}
          <Section title={t("drTemps")}>
            {stock.tempAlerts.length === 0 ? <None t={t} /> : stock.tempAlerts.map((a, i) => <KV key={i} k={`${time.format(new Date(a.at))} · ${nm(a.location, a.locationEn)}`} v={`${a.temp}°`} />)}
          </Section>
        </div>

        <Section title={t("drWaste")}>
          {stock.waste.length === 0 ? (
            <None t={t} />
          ) : (
            <>
              {stock.waste.map((w, i) => (
                <KV key={i} k={`${nm(w.item, w.itemEn)} · ${fmtQty(w.qty, w.unit, ti)}${w.reason ? ` · ${ti(`wr_${w.reason}`)}` : ""}`} v={money(w.valueFils)} />
              ))}
              <KV k={t("drTotal")} v={money(wasteTotal)} strong />
            </>
          )}
        </Section>

        <footer className="mt-6 flex items-end justify-between gap-4 pt-2">
          <span>{t("drSignature")}</span>
          <span className="h-px flex-1 border-b border-dotted border-black" />
        </footer>
      </article>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-3 break-inside-avoid">
      <h2 className="mb-1 border-b border-neutral-400 pb-0.5 text-[1.05em] font-bold">{title}</h2>
      {children}
    </section>
  );
}

function KV({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3 py-[1px]", strong && "font-bold")}>
      <span className="min-w-0">{k}</span>
      <span className="shrink-0 tabular-nums">
        <bdi>{v}</bdi>
      </span>
    </div>
  );
}

function None({ t }: { t: (k: "drNone") => string }) {
  return <p className="text-neutral-500">{t("drNone")}</p>;
}
