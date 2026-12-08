import { Banknote, CalendarClock, ClipboardCheck, CreditCard, CarFront, QrCode, Receipt, ShoppingBag, Smartphone, TrendingUp, Truck, Wallet } from "@/components/ui/icons";
import Link from "next/link";
import { BranchSelect, DateSelect } from "@/components/admin/branch-select";
import { DayReportLink } from "@/components/admin/day-report-link";
import { StockAlertsPanel } from "@/components/inventory/alerts-panel";
import { HoursChart } from "@/components/admin/hours-chart";
import { Pulse } from "@/components/admin/pulse";
import { TopItems } from "@/components/admin/top-items";
import { PageHeader, Panel } from "@/components/admin/ui";
import { LiveRefresh } from "@/components/inventory/live-refresh";
import { Roll } from "@/components/ui/roll";
import { adminDict } from "@/i18n/dictionaries/admin";
import { hrDict } from "@/i18n/dictionaries/hr";
import { invDict } from "@/i18n/dictionaries/inventory";
import { getLocale, getT } from "@/i18n/server";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { listBranches } from "@/server/menu";
import { salesReport } from "@/server/reports";
import { requirePanel, type Panel as PanelName } from "@/server/admin-auth";
import { actorFromSession } from "@/server/auth";
import { listCountRequests } from "@/server/count-requests";
import { pendingRequests } from "@/server/hr-requests";
import { latestOrders, productImages } from "@/server/pulse";
import { listCounts, listTransfers, stockAlerts } from "@/server/stock-reports";
import { addDays, businessDate } from "@/server/time";
import { feedbackSummary, listFeedback } from "@/server/feedback";
import { bakeryStock } from "@/server/stock-reports";
import { BakeryStockList, LevelSummary } from "@/components/inventory/bakery-stock";
import { AREA_TONE, StarRow } from "@/components/admin/feedback-bits";
import { FEEDBACK_AREAS, SLOW_MINUTES } from "@/lib/feedback";
import { pick } from "@/i18n/config";

type Search = Promise<{ branch?: string; date?: string }>;

/**
 * Dashboard: one business day's sales, orders and top items (owner: all branches or one; a branch
 * manager: their branch only), with what needs attention (counts to review, deliveries on the way).
 */
export async function DashboardPage({ panel, searchParams }: { panel: PanelName; searchParams: Search }) {
  const sp = await searchParams;
  const base = `/${panel}`;
  const session = await requirePanel(panel);
  const managerBranch = session.branchId;
  const [t, locale, branches] = await Promise.all([getT(adminDict), getLocale(), listBranches()]);
  const today = businessDate();
  const date = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) && sp.date <= today ? sp.date : today;
  const branchId = managerBranch ?? branches.find((b) => String(b.id) === sp.branch)?.id ?? null;
  const [report, alerts, ti, pendingCounts, onTheWay, requests] = await Promise.all([
    salesReport({ branchId, from: date, to: date, topLimit: 8 }),
    stockAlerts(branchId),
    getT(invDict),
    listCounts({ branchId, status: "submitted", limit: 100 }),
    listTransfers({ branchId, status: "sent", direction: branchId === null ? "any" : "in", limit: 100 }),
    managerBranch === null ? Promise.resolve([]) : listCountRequests({ branchId: managerBranch, openOnly: true }),
  ]);
  // Approving counts is the branch manager's job; the owner follows them on the counts page.
  const [leaves, th] = await Promise.all([pendingRequests(actorFromSession(session)), getT(hrDict)]);
  const todo = [
    { n: leaves, label: th("reqPendingN", { n: leaves }), href: `${base}/${managerBranch === null ? "hr" : "attendance"}?tab=requests`, icon: CalendarClock },
    { n: requests.length, label: t("todoRequests", { n: requests.length }), href: `${base}/counts`, icon: ClipboardCheck },
    { n: managerBranch === null ? 0 : pendingCounts.length, label: t("todoCounts", { n: pendingCounts.length }), href: `${base}/counts`, icon: ClipboardCheck },
    { n: onTheWay.length, label: t("todoTransfers", { n: onTheWay.length }), href: `${base}/inventory?tab=transfers${branchId ? `&site=${branchId}` : "&site=all"}`, icon: Truck },
  ].filter((x) => x.n > 0);
  const money = (fils: number) => formatMoney(fils, locale);
  const [before, pulse, images, rating, lowRatings, central] = await Promise.all([
    salesReport({ branchId, from: addDays(date, -7), to: addDays(date, -7), topLimit: 1 }),
    date === today ? latestOrders(branchId) : Promise.resolve([]),
    productImages(report.topItems.map((i) => i.productId)),
    feedbackSummary({ branchId, from: date, to: date }),
    listFeedback({ branchId, from: date, to: date, filter: "low", limit: 3 }),
    managerBranch === null ? bakeryStock() : Promise.resolve(null),
  ]);
  const centralShort = central ? central.rows.filter((r) => r.level !== "ok") : [];
  // Today is compared with the same hours of last week, not with its whole day.
  const hourNow = date === today ? (new Date(Date.now() + 3 * 3600_000).getUTCHours() + 20) % 24 : 23;
  const s = report.summary;

  // Business day runs 04:00 -> 03:59, so show the hours in that order.
  const hours = [...report.byHour.slice(4), ...report.byHour.slice(0, 4)];
  const lastHours = [...before.byHour.slice(4), ...before.byHour.slice(0, 4)];
  const upToNow = (list: typeof hours, k: "sales" | "orders") => list.slice(0, hourNow + 1).reduce((a, h) => a + h[k], 0);
  const change = (now: number, was: number) => (was > 0 ? Math.round(((now - was) / was) * 100) : null);
  const methodLabel = { cash: t("methodCash"), card: t("methodCard"), cliq: t("methodCliq"), online: t("methodOnline"), app: t("methodApp") } as const;
  const methodIcon = { cash: Banknote, card: CreditCard, cliq: Smartphone, online: Wallet, app: Truck } as const;

  const stats = [
    { label: t("sales"), value: money(s.sales), sub: t("taxIncludedAmount", { amount: money(s.tax) }), icon: TrendingUp, accent: true, change: change(upToNow(hours, "sales"), upToNow(lastHours, "sales")) },
    { label: t("orders"), value: String(s.orders), sub: report.bySource.map((b) => `${b.source === "qr" ? "QR" : "POS"} ${b.orders}`).join(" · ") || "—", icon: Receipt, accent: false, change: change(upToNow(hours, "orders"), upToNow(lastHours, "orders")) },
    { label: t("averageOrder"), value: money(s.averageOrder), sub: "", icon: ShoppingBag, accent: false, change: change(s.averageOrder, before.summary.averageOrder) },
    { label: t("collected"), value: money(s.collected - s.refunded), sub: s.refunded ? t("refunded", { amount: money(s.refunded) }) : "", icon: Wallet, accent: false, change: null },
  ];

  return (
    <>
      <PageHeader
        title={date === today ? t("dashboardTitle") : t("sales")}
        subtitle={t("dashboardSubtitle")}
        actions={
          <>
            <DateSelect value={date} max={today} />
            {managerBranch === null && <BranchSelect branches={branches} value={branchId} allowAll />}
            <DayReportLink base={base} date={date} branchId={managerBranch === null ? branchId : null} label={t("printDayReport")} />
          </>
        }
      />

      {todo.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {todo.map((x) => {
            const Icon = x.icon;
            return (
              <Link key={x.label} href={x.href} className="flex min-h-11 items-center gap-2.5 rounded-full border border-season/50 bg-season-soft px-4 text-[14px] font-semibold text-season-ink transition-colors hover:border-season">
                <Icon className="size-4" aria-hidden />
                {x.label}
              </Link>
            );
          })}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((st) => {
          const Icon = st.icon;
          return (
            <div key={st.label} className={cn("lean ai-host rounded-tile border p-4 md:p-5", st.accent ? "border-action/40 bg-action-soft" : "border-line bg-surface")}>
              <div className="flex items-center justify-between gap-2 text-sm text-ink-2">
                {st.label}
                <Icon className={cn("size-5", st.accent ? "text-success-ink" : "text-ink-3")} aria-hidden />
              </div>
              <p className="tabular mt-2 text-2xl font-bold md:text-[28px]">
                <Roll text={st.value} />
              </p>
              <p className="mt-1 flex min-h-4 items-center gap-2 truncate text-xs text-ink-3">
                {st.change !== null && (
                  <span className={cn("change-chip rounded-full px-1.5 py-px text-[11px] font-bold", st.change >= 0 ? "bg-action-soft text-success-ink" : "bg-danger-soft text-danger-ink")} title={t("vsLastWeek")}>
                    {`${st.change >= 0 ? "▲" : "▼"} ${Math.abs(st.change)}%`}
                  </span>
                )}
                <span className="truncate">{st.sub || (st.change !== null ? t("vsLastWeek") : "")}</span>
              </p>
            </div>
          );
        })}
      </div>

      {date === today && <LiveRefresh types={["order.", "feedback."]} every={4000} />}
      <div className="mt-4 grid gap-4 lg:grid-cols-[1.35fr_1fr] [&>*]:min-w-0">
        {/* No sales yet: the box is as tall as its message, not stretched to the live orders beside it. */}
        <Panel title={t("byHour")} className={s.orders === 0 ? "self-start" : undefined}>
          {s.orders === 0 ? <p className="py-10 text-center text-ink-3">{t("noSales")}</p> : <HoursChart hours={hours} last={lastHours} upTo={date === today ? hourNow : null} />}
        </Panel>
        {date === today ? (
          <Panel title={t("pulseTitle")}>
            <Pulse initial={pulse} branchId={branchId} showBranch={branchId === null} />
          </Panel>
        ) : (
          <Panel title={t("topItems")}>{report.topItems.length === 0 ? <p className="py-10 text-center text-ink-3">{t("noSales")}</p> : <TopItems items={report.topItems} images={images} />}</Panel>
        )}
      </div>

      {/* Ratings and the bakery side by side on wide screens: less scrolling. */}
      <div className="mt-4 grid gap-4 xl:grid-cols-2 [&>*]:min-w-0">
        <Panel
          title={date === today ? t("fbCardTitle") : t("fbTitle")}
          actions={
            <Link href={`${base}/feedback${branchId && managerBranch === null ? `?branch=${branchId}` : ""}`} className="text-sm font-semibold text-season-ink hover:underline">
              {t("fbSeeAll")}
            </Link>
          }
        >
          {rating.count === 0 ? (
            <p className="py-6 text-center text-ink-3">{t("fbNone")}</p>
          ) : (
            <div className="grid gap-5 sm:grid-cols-[auto_1fr]" data-rating-glance>
              <div className="flex flex-col items-center justify-center gap-1 md:min-w-40 md:border-e md:border-line md:pe-5">
                <p className="tabular text-[40px] leading-none font-bold">{rating.average?.toFixed(1)}</p>
                <StarRow n={Math.round(rating.average ?? 0)} size={16} />
                <p className="text-xs text-ink-3">{t("fbCountN", { n: rating.count })}</p>
                {rating.averageWait !== null && <p className={cn("text-xs", rating.averageWait > SLOW_MINUTES ? "font-bold text-danger-ink" : "text-ink-3")}>{t("fbAvgWait")}: {t("fbMinutes", { n: rating.averageWait })}</p>}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap gap-1.5">
                  {FEEDBACK_AREAS.filter((a) => rating.byArea[a] > 0).map((a) => (
                    <span key={a} className={cn("rounded-full border px-2.5 py-1 text-[12.5px] font-bold", AREA_TONE[a])}>
                      {t(`fbArea_${a}` as "fbArea_bar")} · {rating.byArea[a]}
                    </span>
                  ))}
                  {rating.open > 0 && <span className="rounded-full bg-danger-soft px-2.5 py-1 text-[12.5px] font-bold text-danger-ink">{t("fbOpen")} · {rating.open}</span>}
                  {rating.callbacks > 0 && <span className="rounded-full bg-season-soft px-2.5 py-1 text-[12.5px] font-bold text-season-ink">{t("fbCallbacksN", { n: rating.callbacks })}</span>}
                </div>
                {lowRatings.length > 0 && (
                  <ul className="mt-3 divide-y divide-line">
                    {lowRatings.map((f) => (
                      <li key={f.id} className="flex items-center gap-3 py-2 text-[13px]">
                        <StarRow n={f.rating} size={12} />
                        <span className="min-w-0 flex-1 truncate">
                          {[managerBranch === null ? pick({ nameAr: f.branchAr, nameEn: f.branchEn }, "name", locale) : null, f.place.kind === "table" ? t("tableN", { label: f.place.label }) : f.place.kind === "drive" ? t("driveN", { n: f.place.n }) : t("fbTakeaway"), f.issues.map((i) => t(`fbIssue_${i}` as "fbIssue_taste")).join("، ") || null, f.comment ? `“${f.comment}”` : null].filter(Boolean).join(" · ")}
                        </span>
                        {f.status === "new" && <span className="size-2 shrink-0 rounded-full bg-danger" aria-label={t("fbNeedsFollowUp")} />}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </Panel>

      {central && central.rows.length > 0 && (
          <Panel
            title={ti("bkTitle")}
            actions={
              <Link href={`${base}/bakery`} className="text-sm font-semibold text-season-ink hover:underline">
                {ti("bkSeeAll")}
              </Link>
            }
          >
            <div data-bakery-glance>
              <LevelSummary rows={central.rows} t={ti} />
              {centralShort.length > 0 && (
                <div className="mt-4">
                  <p className="mb-2 text-[13px] font-bold text-ink-3">{ti("bkLowOut")}</p>
                  <BakeryStockList rows={centralShort.slice(0, 6)} locale={locale} t={ti} />
                </div>
              )}
            </div>
          </Panel>
      )}
      </div>

      <div className="mt-4">
        <StockAlertsPanel alerts={alerts} t={ti} locale={locale} allSites={branchId === null} base={base} panel={panel} />
      </div>

      {date === today && (
        <div className="mt-4">
          <Panel title={t("topItems")}>{report.topItems.length === 0 ? <p className="py-10 text-center text-ink-3">{t("noSales")}</p> : <div className="[&_ol]:grid [&_ol]:gap-x-6 md:[&_ol]:grid-cols-2"><TopItems items={report.topItems} images={images} /></div>}</Panel>
        </div>
      )}

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <Panel title={t("byMethod")}>
          <ul className="flex flex-col divide-y divide-line">
            {report.byMethod.filter((m) => (m.method !== "online" && m.method !== "app") || m.payments > 0).map((m) => {
              const Icon = methodIcon[m.method];
              return (
                <li key={m.method} className="flex min-h-12 items-center gap-3">
                  <Icon className="size-5 text-ink-3" aria-hidden />
                  <span className="flex-1 text-[15px]">{methodLabel[m.method]}</span>
                  <span className="text-sm text-ink-3 tabular">{m.payments}</span>
                  <span className="w-28 text-end font-semibold tabular">
                    <Roll text={money(m.amount - m.refunded)} />
                  </span>
                </li>
              );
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
                    <Roll text={money(row?.sales ?? 0)} />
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
                  <Roll text={money(report.drive.sales)} />
                </span>
              </li>
            )}
          </ul>
        </Panel>
      </div>
    </>
  );
}
