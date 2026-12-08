"use client";

import { ArrowRight, Download, Plus, Printer, X } from "@/components/ui/icons";
import { useState } from "react";
import { RangeSelect } from "@/components/admin/branch-select";
import { IconButton, useAdminApi } from "@/components/admin/ui";
import { usePortal } from "@/components/portal/portal-context";
import { Badge, Button, Dialog, Input } from "@/components/ui";
import { Roll } from "@/components/ui/roll";
import { hrDict } from "@/i18n/dictionaries/hr";
import { useT } from "@/i18n/client";
import { clockAt, GRACE_MIN, hm, type Totals } from "@/lib/attendance-math";
import { cn } from "@/lib/cn";
import { timeRange } from "@/lib/hr-requests";
import { jobLabel } from "@/lib/jobs";
import type { AttendanceRow, PunchRow } from "@/server/hr";
import { ManualPunchDialog, StatusBadge, useDayLabel, useQuery, useSiteName, useWhen, type Site } from "./shared";

const sum = (list: Totals[]): Totals =>
  list.reduce((a, b) => Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v + b[k as keyof Totals]])) as Totals, { scheduled: 0, present: 0, absent: 0, leave: 0, off: 0, lateDays: 0, lateMin: 0, earlyMin: 0, workedMin: 0, scheduledMin: 0, overtimeMin: 0, missing: 0, departures: 0, departureMin: 0 });

/** Attended scheduled shifts over shifts that are decided (came or absent). */
const rate = (x: Totals) => (x.scheduled ? `${Math.round(((x.scheduled - x.absent) / x.scheduled) * 100)}%` : "—");

export function ReportsTab({ rows, sites, branchId, from, to, today, detail }: { rows: AttendanceRow[]; sites: Site[]; branchId: number | null; from: string; to: string; today: string; detail: { row: AttendanceRow; punches: PunchRow[] } | null }) {
  const t = useT(hrDict);
  const siteName = useSiteName(sites);
  const dayLabel = useDayLabel();
  const { go } = useQuery();
  const { portal } = usePortal();
  const total = sum(rows.map((r) => r.totals));
  const manual = rows.reduce((a, r) => a + r.manual, 0);
  const bySite = sites.map((s) => ({ site: s, rows: rows.filter((r) => r.employee.branchId === s.id) })).filter((x) => x.rows.length);
  const tiles: [string, string, string?][] = [
    [t("attendanceRate"), rate(total)],
    [t("colWorked"), hm(total.workedMin)],
    [t("colOvertime"), hm(total.overtimeMin)],
    [t("colLateDays"), String(total.lateDays), total.lateDays ? "text-warning" : undefined],
    [t("colAbsent"), String(total.absent), total.absent ? "text-danger-ink" : undefined],
    [t("colMissing"), String(total.missing), total.missing ? "text-warning" : undefined],
  ];
  const exportHref = `/api/hr/export?${new URLSearchParams({ app: portal, from, to, ...(branchId ? { branch: String(branchId) } : {}) }).toString()}`;

  return (
    <div className="flex flex-col gap-4" data-report="hr">
      {/* paper: black on white whatever the theme, wide tables not cut */}
      <style>{`@media print {
        @page { size: A4 landscape; margin: 10mm; }
        html, body { background: #fff !important; }
        [data-report="hr"], [data-report="hr"] * { color: #000 !important; background: transparent !important; border-color: #bbb !important; overflow: visible !important; }
        [data-report="hr"] table { font-size: 8.5pt; }
        [data-report="hr"] tr { break-inside: avoid; }
        [data-report="hr"] tfoot { display: table-row-group; }
      }`}</style>
      <p className="hidden text-lg font-bold print:block">
        {t("titleManager")} · {branchId === null ? t("allBranches") : siteName(branchId)} · {dayLabel(from)} – {dayLabel(to)}
      </p>
      <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <RangeSelect from={from} to={to} today={today} />
        <div className="flex gap-2">
          {!detail && (
            <a href={exportHref} download data-action="export" className="flex min-h-[46px] items-center gap-2 rounded-full border border-line-strong px-4 text-sm font-semibold hover:bg-control">
              <Download className="size-4" aria-hidden />
              {t("exportExcel")}
            </a>
          )}
          <button type="button" onClick={() => window.print()} className="flex min-h-[46px] items-center gap-2 rounded-full border border-line-strong px-4 text-sm font-semibold hover:bg-control">
            <Printer className="size-4" aria-hidden />
            {t("print")}
          </button>
        </div>
      </div>

      {detail ? (
        <EmployeeSheet row={detail.row} punches={detail.punches} sites={sites} from={from} today={today} onBack={() => go({ employee: null })} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {tiles.map(([label, value, tone]) => (
              <div key={label} className="rounded-tile border border-line bg-surface p-4">
                <p className="text-sm text-ink-2">{label}</p>
                <p className={cn("tabular mt-1 text-2xl font-bold", tone)}>
                  <Roll text={value} />
                </p>
              </div>
            ))}
          </div>

          {branchId === null && bySite.length > 0 && (
            <Table
              title={t("byBranch")}
              head={[t("branch"), t("colEmployees"), t("attendanceRate"), t("colAbsent"), t("colLateDays"), t("colLateMin"), t("colWorked"), t("colOvertime"), t("colMissing"), t("colManual")]}
              rows={bySite.map(({ site, rows: list }) => {
                const x = sum(list.map((r) => r.totals));
                return { key: site.id, onClick: () => go({ branch: String(site.id) }), cells: [siteName(site.id), list.length, rate(x), x.absent, x.lateDays, x.lateMin, hm(x.workedMin), hm(x.overtimeMin), x.missing, list.reduce((a, r) => a + r.manual, 0)] };
              })}
            />
          )}

          <Table
            title={t("byEmployee")}
            empty={t("noData")}
            head={[t("employee"), ...(branchId === null ? [t("branch")] : []), t("colScheduled"), t("colPresent"), t("colAbsent"), t("colLeave"), t("colLateDays"), t("colLateMin"), t("colEarlyMin"), t("colDeparture"), t("colWorked"), t("colOvertime"), t("colMissing"), t("colManual")]}
            rows={rows.map(({ employee: e, totals: x, manual: m }) => ({
              key: e.id,
              onClick: () => go({ employee: String(e.id) }),
              cells: [e.name, ...(branchId === null ? [siteName(e.branchId)] : []), x.scheduled, x.present, x.absent, x.leave, x.lateDays, x.lateMin, x.earlyMin, hm(x.departureMin), hm(x.workedMin), hm(x.overtimeMin), x.missing, m],
            }))}
            foot={rows.length > 1 ? [t("total"), ...(branchId === null ? [""] : []), total.scheduled, total.present, total.absent, total.leave, total.lateDays, total.lateMin, total.earlyMin, hm(total.departureMin), hm(total.workedMin), hm(total.overtimeMin), total.missing, manual] : undefined}
          />
        </>
      )}
      <p className="text-xs text-ink-3">{t("graceNote", { n: GRACE_MIN })}</p>
    </div>
  );
}

type Cell = string | number;
function Table({ title, head, rows, foot, empty }: { title: string; head: string[]; rows: { key: number; cells: Cell[]; onClick: () => void }[]; foot?: Cell[]; empty?: string }) {
  return (
    <section className="overflow-hidden rounded-tile border border-line bg-surface">
      <h2 className="border-b border-line px-4 py-3 text-base font-bold md:px-5">{title}</h2>
      {rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-ink-3">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="tabular w-full text-sm">
            <thead className="text-xs text-ink-3">
              <tr>
                {head.map((h, i) => (
                  <th key={h} className={cn("px-3 py-2 font-semibold", i === 0 ? "text-start md:ps-5" : "text-center")}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} data-row={r.key} onClick={r.onClick} className="cursor-pointer border-t border-line hover:bg-control/60">
                  {r.cells.map((c, i) => (
                    <td key={i} className={cn("px-3 py-2.5 whitespace-nowrap", i === 0 ? "font-semibold md:ps-5" : "text-center", c === 0 || c === "0:00" ? "text-ink-4" : "")}>
                      {i === 0 ? (
                        <button type="button" className="text-start hover:underline">
                          {c}
                        </button>
                      ) : (
                        c
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            {foot && (
              <tfoot>
                <tr className="border-t border-line-strong font-bold">
                  {foot.map((c, i) => (
                    <td key={i} className={cn("px-3 py-2.5", i === 0 ? "md:ps-5" : "text-center")}>
                      {c}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </section>
  );
}

function EmployeeSheet({ row, punches, sites, from, today, onBack }: { row: AttendanceRow; punches: PunchRow[]; sites: Site[]; from: string; today: string; onBack: () => void }) {
  const t = useT(hrDict);
  const dayLabel = useDayLabel();
  const when = useWhen();
  const siteName = useSiteName(sites);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<PunchRow | null>(null);
  const x = row.totals;
  const days = [...row.days].filter((d) => d.date <= today && (d.kind !== null || d.punches > 0));
  return (
    <>
      <section className="overflow-hidden rounded-tile border border-line bg-surface">
        <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3 md:px-5">
          <IconButton label={t("back")} onClick={onBack} className="print:hidden">
            <ArrowRight className="size-5 ltr:rotate-180" aria-hidden />
          </IconButton>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-bold">{row.employee.name}</h2>
            <p className="text-xs text-ink-3">
              {siteName(row.employee.branchId)}
              {row.employee.jobTitle && ` · ${jobLabel(t, row.employee.jobTitle)}`}
            </p>
          </div>
          <p className="tabular text-sm text-ink-2">
            {[`${t("colWorked")} ${hm(x.workedMin)}`, `${t("colOvertime")} ${hm(x.overtimeMin)}`, `${t("colLateMin")} ${x.lateMin}`, `${t("colAbsent")} ${x.absent}`, `${t("colLeave")} ${x.leave}`, ...(x.departureMin ? [`${t("colDeparture")} ${hm(x.departureMin)}`] : [])].join(" · ")}
          </p>
          <Button size="sm" variant="secondary" className="rounded-full print:hidden" start={<Plus className="size-4" aria-hidden />} onClick={() => setAdding(true)} data-action="add-punch">
            {t("addPunch")}
          </Button>
        </header>
        {days.length === 0 ? (
          <p className="py-10 text-center text-sm text-ink-3">{t("noData")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="tabular w-full text-sm">
              <thead className="text-xs text-ink-3">
                <tr>
                  {[t("day"), t("shift"), t("inAt"), t("outAt"), t("colWorked"), t("colLateMin"), t("colEarlyMin"), t("colOvertime"), t("status")].map((h, i) => (
                    <th key={h} className={cn("px-3 py-2 font-semibold", i === 0 ? "text-start md:ps-5" : "text-center")}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {days.map((d) => (
                  <tr key={d.date} data-day={d.date} className="border-t border-line text-center">
                    <td className="px-3 py-2 text-start font-semibold whitespace-nowrap md:ps-5">{dayLabel(d.date)}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{d.start !== null && d.end !== null ? <bdi dir="ltr">{`${clockAt(d.start)}–${clockAt(d.end)}`}</bdi> : "—"}</td>
                    <td className="px-3 py-2">{d.in === null ? "—" : clockAt(d.in)}</td>
                    <td className="px-3 py-2">{d.out === null ? "—" : clockAt(d.out)}</td>
                    <td className="px-3 py-2">{d.workedMin ? hm(d.workedMin) : "—"}</td>
                    <td className={cn("px-3 py-2", d.lateMin ? "text-warning" : "text-ink-4")}>{d.lateMin || "—"}</td>
                    <td className={cn("px-3 py-2", d.earlyMin ? "text-warning" : "text-ink-4")}>{d.earlyMin || "—"}</td>
                    <td className="px-3 py-2">{d.overtimeMin ? hm(d.overtimeMin) : "—"}</td>
                    <td className="px-3 py-2">
                      <StatusBadge status={d.status} kind={d.kind} />
                      {d.departures.map((x) => (
                        <span key={x.fromMin} className="mt-1 block text-[11px] whitespace-nowrap text-ink-3">
                          {t("departureAt", { h: timeRange(x.fromMin, x.toMin) })}
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="overflow-hidden rounded-tile border border-line bg-surface">
        <h2 className="border-b border-line px-4 py-3 text-base font-bold md:px-5">
          {t("punches")} <span className="tabular text-ink-3">({punches.filter((p) => !p.voidedAt).length})</span>
        </h2>
        {punches.length === 0 ? (
          <p className="py-8 text-center text-sm text-ink-3">{t("noData")}</p>
        ) : (
          <ul className="divide-y divide-line">
            {punches.map((p) => (
              <li key={p.id} data-punch={p.id} className="flex flex-wrap items-center gap-3 px-4 py-2 md:px-5">
                <span className={cn("tabular text-[15px] font-semibold", p.voidedAt && "text-ink-4 line-through")}>{when(p.at)}</span>
                <Badge tone={p.source === "manual" ? "warning" : "neutral"}>{t(`src_${p.source}`)}</Badge>
                {p.lateUpload && <Badge tone="info">{t("lateUpload")}</Badge>}
                <span className="min-w-0 flex-1 text-xs text-ink-3">
                  {[siteName(p.branchId), p.note, p.by ? t("by", { name: p.by }) : null, p.voidedAt ? t("removedBy", { name: p.voidedBy ?? "—", note: p.voidNote ?? "" }) : null].filter(Boolean).join(" · ")}
                </span>
                {!p.voidedAt && (
                  <IconButton label={t("removePunch")} tone="danger" onClick={() => setRemoving(p)} className="print:hidden">
                    <X className="size-4" aria-hidden />
                  </IconButton>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      {adding && <ManualPunchDialog employee={row.employee} date={today < from ? from : today} today={today} onClose={() => setAdding(false)} />}
      {removing && <RemoveDialog punch={removing} label={when(removing.at)} onClose={() => setRemoving(null)} />}
    </>
  );
}

function RemoveDialog({ punch, label, onClose }: { punch: PunchRow; label: string; onClose: () => void }) {
  const t = useT(hrDict);
  const { call, busy } = useAdminApi();
  const [note, setNote] = useState("");
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${t("removePunch")} · ${label}`}
      footer={
        <Button
          variant="danger"
          block
          loading={busy}
          disabled={note.trim().length < 2}
          data-action="confirm-remove"
          onClick={async () => {
            if (await call(`/api/hr/punches/${punch.id}`, { method: "DELETE", body: { note: note.trim() }, success: t("saved") })) onClose();
          }}
        >
          {t("removePunch")}
        </Button>
      }
    >
      <Input label={t("reason")} hint={t("removeHint")} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
    </Dialog>
  );
}
