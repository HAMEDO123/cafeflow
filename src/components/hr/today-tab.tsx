"use client";

import { Fingerprint, Link2, Plus } from "@/components/ui/icons";
import Link from "next/link";
import { useState } from "react";
import { DateSelect } from "@/components/admin/branch-select";
import { IconButton } from "@/components/admin/ui";
import { Roll } from "@/components/ui/roll";
import { hrDict } from "@/i18n/dictionaries/hr";
import { useT } from "@/i18n/client";
import { clockAt, hm, type DayResult } from "@/lib/attendance-math";
import { cn } from "@/lib/cn";
import { timeRange } from "@/lib/hr-requests";
import type { AttendanceRow, DeviceView } from "@/server/hr";
import { isOnline, ManualPunchDialog, StatusBadge, useQuery, useSiteName, useWhen, type Site } from "./shared";

const HERE = ["working"];
const NOT_HERE = ["notArrived", "absent"];
type Filter = "all" | "here" | "late" | "notHere";
const matches = (f: Filter, d: DayResult) => f === "all" || (f === "here" ? HERE.includes(d.status) : f === "late" ? d.lateMin > 0 : NOT_HERE.includes(d.status));

export function TodayTab({ rows, sites, branchId, devices, unlinked, date, today, now }: { rows: AttendanceRow[]; sites: Site[]; branchId: number | null; devices: DeviceView[]; unlinked: number; date: string; today: string; now: number }) {
  const t = useT(hrDict);
  const siteName = useSiteName(sites);
  const when = useWhen();
  const { href, go } = useQuery();
  const [filter, setFilter] = useState<Filter>("all");
  const [punch, setPunch] = useState<{ id: number; name: string } | null>(null);
  const active = rows.filter((r) => r.employee.active || r.days[0].punches > 0);
  const count = (list: AttendanceRow[]) => ({
    expected: list.filter((r) => r.days[0].kind === "shift").length,
    here: list.filter((r) => matches("here", r.days[0])).length,
    late: list.filter((r) => matches("late", r.days[0])).length,
    notHere: list.filter((r) => matches("notHere", r.days[0])).length,
  });
  const c = count(active);
  const tiles: [Filter, string, number, string?][] = [
    ["all", t("expected"), c.expected],
    ["here", t("presentNow"), c.here, "text-success-ink"],
    ["late", t("lateToday"), c.late, c.late ? "text-warning" : undefined],
    ["notHere", t("notHere"), c.notHere, c.notHere ? "text-danger-ink" : undefined],
  ];
  const shownSites = sites.filter((s) => (branchId === null ? active.some((r) => r.employee.branchId === s.id) : s.id === branchId));

  const deviceLine = (id: number) => {
    const mine = devices.filter((d) => d.branchId === id && d.active);
    if (!mine.length) return { label: t("deviceNone"), tone: "text-ink-4" };
    const off = mine.find((d) => !isOnline(d.lastSeenAt, now));
    if (!off) return { label: t("deviceOnline"), tone: "text-success-ink" };
    return { label: off.lastSeenAt ? `${t("deviceOffline")} · ${t("deviceLast", { at: when(off.lastSeenAt) })}` : t("deviceOffline"), tone: "text-warning" };
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <DateSelect value={date} max={today} />
        {unlinked > 0 && (
          <Link href={href({ tab: "people" })} className="flex min-h-11 items-center gap-2 rounded-full border border-season/50 bg-season-soft px-4 text-[14px] font-semibold text-season-ink hover:border-season">
            <Link2 className="size-4" aria-hidden />
            {t("unlinkedN", { n: unlinked })} · {t("unlinkedGo")}
          </Link>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(([key, label, n, tone]) => (
          <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} className={cn("rounded-tile border bg-surface p-4 text-start transition-colors", filter === key ? "border-season" : "border-line hover:border-line-strong")}>
            <span className="text-sm text-ink-2">{label}</span>
            <span className={cn("tabular mt-1 block text-[28px] leading-tight font-bold", tone)}>
              <Roll text={String(n)} />
            </span>
          </button>
        ))}
      </div>

      {active.length === 0 ? (
        <div className="rounded-tile border border-line bg-surface px-5 py-12 text-center">
          <Fingerprint className="mx-auto size-8 text-ink-4" aria-hidden />
          <p className="mt-3 font-bold">{t("noEmployees")}</p>
          <p className="mt-1 text-sm text-ink-3">{t("noEmployeesHint")}</p>
          <p className={cn("mt-3 text-xs", branchId !== null ? deviceLine(branchId).tone : "text-ink-4")}>{branchId !== null ? deviceLine(branchId).label : ""}</p>
        </div>
      ) : (
        shownSites.map((s) => {
          const mine = active.filter((r) => r.employee.branchId === s.id);
          const list = mine.filter((r) => matches(filter, r.days[0]));
          const sc = count(mine);
          const dev = deviceLine(s.id);
          return (
            <section key={s.id} className="overflow-hidden rounded-tile border border-line bg-surface" data-site={s.id}>
              <header className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-4 py-3 md:px-5">
                <h2 className="text-base font-bold">{siteName(s.id)}</h2>
                <span className="tabular text-xs text-ink-3">
                  {t("presentNow")} {sc.here}/{sc.expected}
                </span>
                <span className={cn("ms-auto text-xs", dev.tone)}>{dev.label}</span>
              </header>
              {list.length === 0 ? (
                <p className="px-5 py-6 text-center text-sm text-ink-3">{t("nobodyMatches")}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {list.map((r) => {
                    const d = r.days[0];
                    return (
                      <li key={r.employee.id} data-employee={r.employee.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 md:px-5">
                        <button type="button" onClick={() => go({ tab: "reports", employee: String(r.employee.id) })} className="flex min-w-44 flex-1 items-center gap-3 text-start">
                          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-control text-[15px] font-bold">{r.employee.name.trim().charAt(0)}</span>
                          <span className="min-w-0">
                            <span className="block truncate text-[15px] font-semibold hover:underline">{r.employee.name}</span>
                            <span className="block truncate text-xs text-ink-3">
                              {d.start !== null && d.end !== null ? <bdi dir="ltr">{`${clockAt(d.start)} – ${clockAt(d.end)}`}</bdi> : d.kind ? t(`kind_${d.kind}`) : t("noShift")}
                              {d.departures.map((x) => ` · ${t("departureAt", { h: timeRange(x.fromMin, x.toMin) })}`).join("")}
                              {r.otherBranches.length > 0 && ` · ${t("atOtherBranch", { b: r.otherBranches.map(siteName).join("، ") })}`}
                            </span>
                          </span>
                        </button>
                        <div className="tabular flex gap-4 text-sm">
                          <Time label={t("inAt")} ms={d.in} warn={d.lateMin > 0} />
                          <Time label={t("outAt")} ms={d.out} warn={d.earlyMin > 0} />
                        </div>
                        <div className="flex min-w-36 flex-col items-end gap-1">
                          <StatusBadge status={d.status} kind={d.kind} />
                          <span className="text-xs text-ink-3">
                            {[d.lateMin ? t("lateBy", { t: hm(d.lateMin) }) : "", d.earlyMin ? t("earlyBy", { t: hm(d.earlyMin) }) : "", d.overtimeMin ? t("overBy", { t: hm(d.overtimeMin) }) : "", d.workedMin ? t("worked", { t: hm(d.workedMin) }) : ""].filter(Boolean).join(" · ")}
                          </span>
                        </div>
                        <IconButton label={`${t("addPunch")} · ${r.employee.name}`} onClick={() => setPunch(r.employee)}>
                          <Plus className="size-4" aria-hidden />
                        </IconButton>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })
      )}
      {punch && <ManualPunchDialog employee={punch} date={date} today={today} onClose={() => setPunch(null)} />}
    </div>
  );
}

function Time({ label, ms, warn }: { label: string; ms: number | null; warn: boolean }) {
  return (
    <span className="w-14 text-center">
      <span className="block text-[11px] text-ink-3">{label}</span>
      <span className={cn("block font-semibold", ms === null ? "text-ink-4" : warn ? "text-warning" : "")}>{ms === null ? "—" : clockAt(ms)}</span>
    </span>
  );
}
