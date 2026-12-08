import { Clock3, MessageSquare, Phone, Star } from "@/components/ui/icons";
import Link from "next/link";
import { BranchSelect } from "@/components/admin/branch-select";
import { AREA_TONE, StarRow } from "@/components/admin/feedback-bits";
import { FeedbackCard, type FeedbackWire } from "@/components/admin/feedback-card";
import { PageHeader, Panel } from "@/components/admin/ui";
import { LiveRefresh } from "@/components/inventory/live-refresh";
import { adminDict } from "@/i18n/dictionaries/admin";
import { pick } from "@/i18n/config";
import { getLocale, getT } from "@/i18n/server";
import { cn } from "@/lib/cn";
import { FEEDBACK_AREAS, FEEDBACK_ISSUES, SLOW_MINUTES, type FeedbackIssue } from "@/lib/feedback";
import { requirePanel, type Panel as PanelName } from "@/server/admin-auth";
import { feedbackSummary, listFeedback, type FeedbackFilter } from "@/server/feedback";
import { listBranches } from "@/server/menu";
import { addDays, businessDate } from "@/server/time";

type Search = Promise<{ branch?: string; days?: string; show?: string }>;
const PERIODS = [1, 7, 30] as const;
const FILTERS: FeedbackFilter[] = ["open", "low", "all"];

/**
 * Guests' ratings: how the branch is doing, where things go wrong (the bar, the service, the place,
 * the price), and each rating with its order to follow up. The owner sees every branch side by side.
 */
export async function FeedbackPage({ panel, searchParams }: { panel: PanelName; searchParams: Search }) {
  const sp = await searchParams;
  const session = await requirePanel(panel);
  const managerBranch = session.branchId;
  const [t, locale, branches] = await Promise.all([getT(adminDict), getLocale(), listBranches()]);
  const branchId = managerBranch ?? branches.find((b) => String(b.id) === sp.branch)?.id ?? null;
  const days = PERIODS.find((d) => String(d) === sp.days) ?? 7;
  const show = FILTERS.find((f) => f === sp.show) ?? "all";
  const to = businessDate();
  const from = addDays(to, -(days - 1));
  const [summary, rows] = await Promise.all([feedbackSummary({ branchId, from, to }), listFeedback({ branchId, from, to, filter: show })]);
  const list = JSON.parse(JSON.stringify(rows)) as FeedbackWire[];
  const base = `/${panel}/feedback`;
  const href = (patch: Record<string, string | number>) => {
    const q = new URLSearchParams({ ...(branchId && managerBranch === null ? { branch: String(branchId) } : {}), days: String(days), show, ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, String(v)])) });
    return `${base}?${q}`;
  };
  const lows = summary.stars[0] + summary.stars[1] + summary.stars[2];
  const maxArea = Math.max(1, ...Object.values(summary.byArea));
  const maxStars = Math.max(1, ...summary.stars);

  const tiles = [
    { label: t("fbAverage"), value: summary.average === null ? "—" : summary.average.toFixed(1), extra: summary.average === null ? null : <StarRow n={Math.round(summary.average)} size={14} />, icon: Star, tone: "" },
    { label: t("fbCount"), value: String(summary.count), extra: <span>{t("fbLowN", { n: lows })}</span>, icon: MessageSquare, tone: "" },
    { label: t("fbOpen"), value: String(summary.open), extra: summary.callbacks ? <span className="font-semibold text-season-ink">{t("fbCallbacksN", { n: summary.callbacks })}</span> : null, icon: Phone, tone: summary.open ? "border-danger/40 bg-danger-soft" : "" },
    { label: t("fbAvgWait"), value: summary.averageWait === null ? "—" : t("fbMinutes", { n: summary.averageWait }), extra: <span>{t("fbSlowOver", { n: SLOW_MINUTES })}</span>, icon: Clock3, tone: summary.averageWait !== null && summary.averageWait > SLOW_MINUTES ? "border-danger/40 bg-danger-soft" : "" },
  ];

  return (
    <>
      <LiveRefresh types={["feedback."]} every={1500} />
      <PageHeader
        title={t("fbTitle")}
        subtitle={t(managerBranch === null ? "fbSubtitleOwner" : "fbSubtitle")}
        actions={
          <>
            <div className="flex rounded-full border border-line-2 bg-surface p-1" role="group" aria-label={t("fbPeriod")}>
              {PERIODS.map((d) => (
                <Link key={d} href={href({ days: d })} aria-current={d === days ? "true" : undefined} className={cn("flex min-h-9 items-center rounded-full px-3.5 text-[13px] font-semibold", d === days ? "bg-ink text-bg" : "text-ink-2 hover:text-ink")}>
                  {t(`fbDays_${d}` as "fbDays_1")}
                </Link>
              ))}
            </div>
            {managerBranch === null && <BranchSelect branches={branches} value={branchId} allowAll />}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((x) => {
          const Icon = x.icon;
          return (
            <div key={x.label} className={cn("rounded-tile border border-line bg-surface p-4 md:p-5", x.tone)}>
              <div className="flex items-center justify-between gap-2 text-sm text-ink-2">
                {x.label}
                <Icon className="size-5 text-ink-3" aria-hidden />
              </div>
              <p className="tabular mt-2 text-2xl font-bold md:text-[28px]">{x.value}</p>
              <div className="mt-1 flex min-h-4 items-center gap-2 text-xs text-ink-3">{x.extra}</div>
            </div>
          );
        })}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.2fr_1fr] [&>*]:min-w-0">
        <Panel title={t("fbWhere")} hint={t("fbWhereHint")}>
          {lows === 0 ? (
            <p className="py-8 text-center text-ink-3">{t("fbNoProblems")}</p>
          ) : (
            <ul className="flex flex-col gap-3.5" data-areas>
              {FEEDBACK_AREAS.filter((a) => a === "bar" || a === "service" || summary.byArea[a] > 0).map((a) => {
                const n = summary.byArea[a];
                const issues = (Object.keys(FEEDBACK_ISSUES) as FeedbackIssue[]).filter((k) => FEEDBACK_ISSUES[k] === a && summary.byIssue[k]);
                return (
                  <li key={a} data-area={a} data-n={n}>
                    <div className="flex items-center justify-between gap-2 text-[14px]">
                      <span className={cn("rounded-full border px-2.5 py-0.5 text-[12.5px] font-bold", AREA_TONE[a])}>{t(`fbArea_${a}` as "fbArea_bar")}</span>
                      <span className="tabular font-bold">{n}</span>
                    </div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-control">
                      <div className={cn("h-full rounded-full", a === "bar" ? "bg-[#e0803a]" : a === "service" ? "bg-info" : a === "place" ? "bg-[#8b6fd6]" : "bg-ink-3")} style={{ width: `${(n / maxArea) * 100}%` }} />
                    </div>
                    {issues.length > 0 && <p className="mt-1 text-[12px] text-ink-3">{issues.map((k) => `${t(`fbIssue_${k}` as "fbIssue_taste")} ${summary.byIssue[k]}`).join(" · ")}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <Panel title={managerBranch === null && branchId === null ? t("fbByBranch") : t("fbStars")}>
          {managerBranch === null && branchId === null ? (
            summary.byBranch.length === 0 ? (
              <p className="py-8 text-center text-ink-3">{t("fbNone")}</p>
            ) : (
              <ul className="divide-y divide-line" data-by-branch>
                {summary.byBranch.map((b) => (
                  <li key={b.branchId}>
                    <Link href={href({ branch: b.branchId })} className="flex min-h-12 items-center gap-3 hover:text-season-ink">
                      <span className="flex-1 truncate font-semibold">{pick(b, "name", locale)}</span>
                      {b.low > 0 && <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[11px] font-bold text-danger-ink">{t("fbLowN", { n: b.low })}</span>}
                      <span className="text-xs text-ink-3">{t("fbCountN", { n: b.count })}</span>
                      <span className="tabular w-10 text-end font-bold">{b.average.toFixed(1)}</span>
                      <StarRow n={Math.round(b.average)} size={13} />
                    </Link>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <ul className="flex flex-col gap-2">
              {[5, 4, 3, 2, 1].map((s) => (
                <li key={s} className="flex items-center gap-3 text-[13px]">
                  <span className="tabular w-3 font-bold">{s}</span>
                  <span className="text-[#f5b301]" aria-hidden>
                    ★
                  </span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-control">
                    <div className={cn("h-full rounded-full", s <= 3 ? "bg-danger" : "bg-[#f5b301]")} style={{ width: `${(summary.stars[s - 1] / maxStars) * 100}%` }} />
                  </div>
                  <span className="tabular w-6 text-end text-ink-2">{summary.stars[s - 1]}</span>
                </li>
              ))}
              {Object.keys(summary.byPraise).length > 0 && (
                <li className="mt-2 flex flex-wrap gap-1.5">
                  {Object.entries(summary.byPraise)
                    .sort((a, b) => b[1] - a[1])
                    .map(([k, n]) => (
                      <span key={k} className="rounded-full bg-action-soft px-2.5 py-1 text-[12px] font-semibold text-success-ink">
                        {t(`fbPraise_${k}` as "fbPraise_taste")} · {n}
                      </span>
                    ))}
                </li>
              )}
            </ul>
          )}
        </Panel>
      </div>

      <div className="mt-6 mb-3 flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <Link key={f} href={href({ show: f })} aria-current={f === show ? "true" : undefined} className={cn("flex min-h-10 items-center rounded-full border px-4 text-[13px] font-semibold", f === show ? "border-ink bg-ink text-bg" : "border-line-2 text-ink-2 hover:text-ink")}>
            {t(`fbShow_${f}` as "fbShow_all")}
            {f === "open" && summary.open > 0 && <span className="tabular ms-2 grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-[11px] font-bold text-white">{summary.open}</span>}
          </Link>
        ))}
      </div>

      {list.length === 0 ? (
        <p className="rounded-tile border border-dashed border-line-2 py-12 text-center text-ink-3">{t(show === "open" ? "fbNoOpen" : "fbNone")}</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-feedback-list>
          {list.map((f) => (
            <FeedbackCard key={f.id} f={f} />
          ))}
        </div>
      )}
    </>
  );
}
