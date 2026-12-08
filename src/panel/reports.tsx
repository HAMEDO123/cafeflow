import { Banknote, CalendarDays, CreditCard, Percent, CarFront, QrCode, Receipt, ShoppingBag, Smartphone, TrendingUp, Truck, Wallet } from "@/components/ui/icons";
import { BranchSelect, RangeSelect } from "@/components/admin/branch-select";
import { DayReportLink } from "@/components/admin/day-report-link";
import { PageHeader, Panel } from "@/components/admin/ui";
import { adminDict } from "@/i18n/dictionaries/admin";
import { pick } from "@/i18n/config";
import { getLocale, getT } from "@/i18n/server";
import { cn } from "@/lib/cn";
import { Roll } from "@/components/ui/roll";
import { formatMoney } from "@/lib/money";
import { requirePanel, type Panel as PanelName } from "@/server/admin-auth";
import { listBranches } from "@/server/menu";
import { salesBreakdown, salesReport } from "@/server/reports";
import { addDays, businessDate } from "@/server/time";

type Search = Promise<{ branch?: string; from?: string; to?: string }>;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 366;

/**
 * Sales reports for any date range. The owner picks a branch (or all of them, with a per-branch
 * split); a branch manager only ever sees their own branch.
 */
export async function ReportsPage({ panel, searchParams }: { panel: PanelName; searchParams: Search }) {
  const sp = await searchParams;
  const session = await requirePanel(panel);
  const managerBranch = session.branchId;
  const [t, locale, branches] = await Promise.all([getT(adminDict), getLocale(), listBranches()]);
  const today = businessDate();

  let to = sp.to && DATE_RE.test(sp.to) && sp.to <= today ? sp.to : today;
  let from = sp.from && DATE_RE.test(sp.from) ? sp.from : addDays(to, -6);
  if (from > to) [from, to] = [to, from];
  if (from < addDays(to, -(MAX_DAYS - 1))) from = addDays(to, -(MAX_DAYS - 1));
  const branchId = managerBranch ?? branches.find((b) => String(b.id) === sp.branch)?.id ?? null;

  const [report, extra] = await Promise.all([salesReport({ branchId, from, to, topLimit: 15 }), salesBreakdown({ branchId, from, to })]);
  const money = (fils: number) => formatMoney(fils, locale);
  const s = report.summary;
  const days = extra.byDay.length;
  const best = extra.byDay.reduce<(typeof extra.byDay)[number] | null>((b, d) => (d.sales > (b?.sales ?? 0) ? d : b), null);
  const dayFmt = new Intl.DateTimeFormat(locale === "ar" ? "ar-JO" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const dayLabel = (d: string) => dayFmt.format(new Date(`${d}T00:00:00Z`));
  const weekday = new Intl.DateTimeFormat(locale === "ar" ? "ar-JO" : "en-GB", { weekday: "short", timeZone: "UTC" });

  const stats = [
    { label: t("sales"), value: money(s.sales), sub: t("taxIncludedAmount", { amount: money(s.tax) }), icon: TrendingUp, accent: true },
    { label: t("orders"), value: String(s.orders), sub: report.bySource.map((b) => `${b.source === "qr" ? "QR" : "POS"} ${b.orders}`).join(" · ") || "—", icon: Receipt },
    { label: t("averageOrder"), value: money(s.averageOrder), sub: "", icon: ShoppingBag },
    { label: t("collected"), value: money(s.collected - s.refunded), sub: s.refunded ? t("refunded", { amount: money(s.refunded) }) : "", icon: Wallet },
    { label: t("discounts"), value: money(s.discount), sub: "", icon: Percent },
    {
      label: t("dailyAverage"),
      value: money(Math.round(s.sales / Math.max(1, days))),
      sub: best && days > 1 ? `${t("bestDay")}: ${dayLabel(best.date)}` : "",
      icon: CalendarDays,
    },
  ];

  const hours = [...report.byHour.slice(4), ...report.byHour.slice(0, 4)];
  const maxHour = Math.max(1, ...hours.map((h) => h.sales));
  const maxDay = Math.max(1, ...extra.byDay.map((d) => d.sales));
  const maxBranch = Math.max(1, ...extra.byBranch.map((b) => b.sales));
  const maxCashier = Math.max(1, ...extra.byCashier.map((c) => c.amount));
  const maxCat = Math.max(1, ...report.byCategory.map((c) => c.sales));
  const maxTop = Math.max(1, ...report.topItems.map((i) => i.qty));
  const methodLabel = { cash: t("methodCash"), card: t("methodCard"), cliq: t("methodCliq"), online: t("methodOnline"), app: t("methodApp") } as const;
  const methodIcon = { cash: Banknote, card: CreditCard, cliq: Smartphone, online: Wallet, app: Truck } as const;
  const empty = <p className="py-8 text-center text-ink-3">{t("noSalesRange")}</p>;
  const labelEvery = Math.ceil(days / 16);

  return (
    <>
      <PageHeader
        title={t("reportsTitle")}
        subtitle={from === to ? t("reportsSubtitleDay", { date: dayLabel(from) }) : t("reportsSubtitle", { from: dayLabel(from), to: dayLabel(to) })}
        actions={
          <>
            {managerBranch === null && <BranchSelect branches={branches} value={branchId} allowAll />}
            <DayReportLink base={`/${panel}`} date={to} branchId={managerBranch === null ? branchId : null} label={t("printDayReport")} />
          </>
        }
      />

      <div className="mb-4">
        <RangeSelect from={from} to={to} today={today} />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {stats.map((st) => {
          const Icon = st.icon;
          return (
            <div key={st.label} className={cn("lean ai-host rounded-tile border p-4", st.accent ? "border-action/40 bg-action-soft" : "border-line bg-surface")}>
              <div className="flex items-center justify-between gap-2 text-sm text-ink-2">
                {st.label}
                <Icon className={cn("size-5", st.accent ? "text-success-ink" : "text-ink-3")} aria-hidden />
              </div>
              <p className="tabular mt-2 text-xl font-bold md:text-2xl">
                <Roll text={st.value} />
              </p>
              <p className="mt-1 min-h-4 truncate text-xs text-ink-3">{st.sub}</p>
            </div>
          );
        })}
      </div>

      {days > 1 && (
        <Panel title={t("byDay")} className="mt-4">
          {s.orders === 0 ? (
            empty
          ) : (
            <div className="flex h-52 items-end gap-[3px]" dir="ltr" role="img" aria-label={t("byDay")} data-chart="by-day">
              {extra.byDay.map((d, i) => (
                <div key={d.date} className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                  <div
                    className={cn("bar-y w-full rounded-t-[4px] transition-colors", d.sales ? "bg-season group-hover:bg-season-ink" : "bg-control")}
                    style={{ height: `${Math.max(2, (d.sales / maxDay) * 100)}%` }}
                    title={`${weekday.format(new Date(`${d.date}T00:00:00Z`))} ${dayLabel(d.date)} · ${money(d.sales)} · ${t("ordersCount", { count: d.orders })}`}
                  />
                  <span className="h-3 text-[10px] whitespace-nowrap text-ink-3 tabular">{i % labelEvery === 0 ? d.date.slice(8) : ""}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {branchId === null && (
          <Panel title={t("byBranch")}>
            {extra.byBranch.length === 0
              ? empty
              : extra.byBranch.map((b) => (
                  <ShareRow key={b.branchId} label={pick(b, "name", locale)} sub={t("ordersCount", { count: b.orders })} value={money(b.sales)} share={b.sales / maxBranch} pct={s.sales ? b.sales / s.sales : 0} />
                ))}
          </Panel>
        )}

        <Panel title={t("byCashier")}>
          {extra.byCashier.length === 0
            ? empty
            : extra.byCashier.map((c) => (
                <ShareRow key={`${c.staffId ?? "none"}-${c.drive}`} label={`${c.name ?? t("unknownStaff")}${c.drive ? ` · ${t("atDriveTill")}` : ""}`} sub={t("paymentsN", { n: c.payments })} value={money(c.amount)} share={c.amount / maxCashier} color="bg-info" />
              ))}
        </Panel>

        {extra.voids.length > 0 && (
          <Panel title={t("voids")} hint={t("voidsHint")}>
            {extra.voids.map((v) => (
              <ShareRow key={v.staffId ?? "none"} label={v.name ?? t("unknownStaff")} sub={t("voidsN", { n: v.n })} value={money(v.amount)} share={v.amount / Math.max(1, ...extra.voids.map((x) => x.amount))} color="bg-danger" />
            ))}
          </Panel>
        )}

        <Panel title={t("byCategory")}>
          {report.byCategory.length === 0
            ? empty
            : report.byCategory.map((c) => (
                <ShareRow key={c.categoryId ?? "none"} label={pick(c, "name", locale)} sub={t("qtyShort", { qty: c.qty })} value={money(c.sales)} share={c.sales / maxCat} pct={s.subtotal ? c.sales / s.subtotal : 0} />
              ))}
        </Panel>

        <Panel title={t("topItems")}>
          {report.topItems.length === 0 ? (
            empty
          ) : (
            <ol className="flex flex-col gap-3">
              {report.topItems.map((item, i) => (
                <li key={`${item.productId}-${i}`} className="flex items-center gap-3">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-control text-xs font-bold text-ink-2 tabular">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-[15px] font-semibold">{pick(item, "name", locale)}</span>
                      <span className="shrink-0 text-sm text-ink-2 tabular">
                        {t("qtyShort", { qty: item.qty })} · <bdi>{money(item.sales)}</bdi>
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-control">
                      <div className="bar-x h-full rounded-full bg-action" style={{ width: `${(item.qty / maxTop) * 100}%` }} />
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Panel>

        <Panel title={t("byMethod")}>
          <ul className="flex flex-col divide-y divide-line">
            {report.byMethod.filter((m) => (m.method !== "online" && m.method !== "app") || m.payments > 0).map((m) => {
              const Icon = methodIcon[m.method];
              return [
                <li key={m.method} className="flex min-h-12 items-center gap-3">
                  <Icon className="size-5 text-ink-3" aria-hidden />
                  <span className="flex-1 text-[15px]">{methodLabel[m.method]}</span>
                  <span className="text-sm text-ink-3 tabular">{m.payments}</span>
                  <span className="w-28 text-end font-semibold tabular">
                    <bdi>{money(m.amount - m.refunded)}</bdi>
                  </span>
                </li>,
                (m.tips ?? 0) > 0 && (
                  <li key={`${m.method}-tips`} className="flex min-h-10 items-center gap-3 ps-8 text-sm text-ink-3" data-tips>
                    <span className="flex-1">{t("tipsOnline")}</span>
                    <span className="w-28 text-end tabular">
                      <bdi>{money(m.tips ?? 0)}</bdi>
                    </span>
                  </li>
                ),
              ];
            })}
          </ul>
        </Panel>

        <Panel title={t("bySource")}>
          <ul className="flex flex-col divide-y divide-line">
            {(["qr", "pos"] as const).map((src) => {
              const row = report.bySource.find((b) => b.source === src);
              return (
                <li key={src} className="flex min-h-12 items-center gap-3">
                  {src === "qr" ? <QrCode className="size-5 text-ink-3" aria-hidden /> : <Receipt className="size-5 text-ink-3" aria-hidden />}
                  <span className="flex-1 text-[15px]">{src === "qr" ? t("sourceQr") : t("sourcePos")}</span>
                  <span className="text-sm text-ink-3 tabular">{t("ordersCount", { count: row?.orders ?? 0 })}</span>
                  <span className="w-28 text-end font-semibold tabular">
                    <bdi>{money(row?.sales ?? 0)}</bdi>
                  </span>
                </li>
              );
            })}
            {report.drive.orders > 0 && (
              <li className="flex min-h-12 items-center gap-3" data-drive-row>
                <CarFront className="size-5 text-info-ink" aria-hidden />
                <span className="flex-1 text-[15px]">{t("ofDrive")}</span>
                <span className="text-sm text-ink-3 tabular">{t("ordersCount", { count: report.drive.orders })}</span>
                <span className="w-28 text-end font-semibold tabular">
                  <bdi>{money(report.drive.sales)}</bdi>
                </span>
              </li>
            )}
          </ul>
        </Panel>

        {report.byApp.length > 0 && (
          <Panel title={t("appsReport")} className="lg:col-span-2">
            <ul className="flex flex-col divide-y divide-line" data-apps-report>
              {report.byApp.map((a) => (
                <li key={a.app} className="grid min-h-12 grid-cols-2 items-center gap-x-4 gap-y-1 py-2 sm:grid-cols-[1fr_auto_auto_auto_auto]" data-app-row={a.app}>
                  <span className="flex items-center gap-2 text-[15px] font-semibold">
                    <Truck className="size-5 text-ink-3" aria-hidden />
                    {t(a.app)}
                  </span>
                  <span className="text-sm text-ink-3 tabular">{t("ordersCount", { count: a.orders })}</span>
                  <span className="text-sm tabular">
                    <bdi>{money(a.sales)}</bdi>
                  </span>
                  <span className="text-sm text-ink-3 tabular">
                    {t("appCommission")} {a.commissionPct}% · <bdi>−{money(a.commission)}</bdi>
                  </span>
                  <span className="font-bold tabular sm:w-32 sm:text-end">
                    {t("appNet")} <bdi>{money(a.net)}</bdi>
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>

      <Panel title={t("byHour")} className="mt-4">
        {s.orders === 0 ? (
          empty
        ) : (
          <div className="flex h-44 items-end gap-[3px]" dir="ltr" role="img" aria-label={t("byHour")}>
            {hours.map((h) => (
              <div key={h.hour} className="group flex h-full flex-1 flex-col items-center justify-end gap-1">
                <div
                  className={cn("bar-y w-full rounded-t-[4px] transition-colors", h.sales ? "bg-season group-hover:bg-season-ink" : "bg-control")}
                  style={{ height: `${Math.max(2, (h.sales / maxHour) * 100)}%` }}
                  title={`${String(h.hour).padStart(2, "0")}:00 · ${money(h.sales)} · ${t("ordersCount", { count: h.orders })}`}
                />
                <span className="h-4 text-[10px] text-ink-3 tabular">{h.hour % 3 === 1 ? String(h.hour).padStart(2, "0") : ""}</span>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </>
  );
}

function ShareRow({ label, sub, value, share, pct, color = "bg-season" }: { label: string; sub: string; value: string; share: number; pct?: number; color?: string }) {
  return (
    <div className="py-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-[15px] font-semibold">
          {/* <bdi>: an Arabic name in the English page (or the other way) keeps its own direction */}
          <bdi>{label}</bdi> <span className="text-xs font-normal text-ink-3">· <bdi>{sub}</bdi></span>
        </span>
        <span className="shrink-0 font-semibold tabular">
          <bdi>{value}</bdi>
          {pct !== undefined && <span className="ms-2 text-xs font-normal text-ink-3">{Math.round(pct * 100)}%</span>}
        </span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-control">
        <div className={cn("bar-x h-full rounded-full", color)} style={{ width: `${Math.max(0, share) * 100}%` }} />
      </div>
    </div>
  );
}
