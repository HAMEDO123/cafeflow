"use client";

import { ChevronLeft, ChevronRight, Copy, Pencil, Plus } from "@/components/ui/icons";
import { useState } from "react";
import { Check, IconButton, Select, useAdminApi } from "@/components/admin/ui";
import { Button, Dialog, Input, useToast } from "@/components/ui";
import { hrDict } from "@/i18n/dictionaries/hr";
import { useT } from "@/i18n/client";
import { addDaysTo, clock, hm } from "@/lib/attendance-math";
import { cn } from "@/lib/cn";
import type { HrEmployee, HrRosterRow, HrShift } from "@/server/hr";
import { hours, useDayLabel, useQuery } from "./shared";

const LEAVES = ["off", "annual", "sick", "unpaid"] as const;
const toMin = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));

export function RosterTab({ employees, shifts, roster, branchId, week, today }: { employees: HrEmployee[]; shifts: HrShift[]; roster: HrRosterRow[]; branchId: number; week: string; today: string }) {
  const t = useT(hrDict);
  const dayLabel = useDayLabel();
  const toast = useToast();
  const { go } = useQuery();
  const { call, busy } = useAdminApi();
  const [cell, setCell] = useState<{ employee: HrEmployee; date: string } | null>(null);
  const [shift, setShift] = useState<HrShift | "new" | null>(null);
  const [copying, setCopying] = useState(false);
  const [weeks, setWeeks] = useState(1);
  const days = Array.from({ length: 7 }, (_, i) => addDaysTo(week, i));
  const active = shifts.filter((s) => s.active);
  const at = (e: number, d: string) => roster.find((r) => r.employeeId === e && r.date === d);
  const length = (r: HrRosterRow) => (r.kind === "shift" && r.startMin !== null && r.endMin !== null ? (r.endMin > r.startMin ? r.endMin - r.startMin : r.endMin + 1440 - r.startMin) : 0);
  const set = async (kind: string, shiftId?: number) => {
    if (!cell) return;
    if (await call("/api/hr/roster", { method: "PUT", body: { employeeId: cell.employee.id, date: cell.date, kind, shiftId } })) setCell(null);
  };
  const current = cell ? at(cell.employee.id, cell.date) : undefined;

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-tile border border-line bg-surface p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="me-2 text-base font-bold">{t("shifts")}</h2>
          {active.map((s) => (
            <button key={s.id} type="button" onClick={() => setShift(s)} className="flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm hover:border-line-strong" data-shift={s.id}>
              <span className="font-semibold">{s.name}</span>
              <bdi dir="ltr" className="tabular text-ink-3">
                {hours(s.startMin, s.endMin)}
              </bdi>
              <Pencil className="size-3.5 text-ink-3" aria-hidden />
            </button>
          ))}
          <Button size="sm" variant="secondary" start={<Plus className="size-4" aria-hidden />} onClick={() => setShift("new")} className="rounded-full" data-action="new-shift">
            {t("addShift")}
          </Button>
          {active.length === 0 && <span className="text-sm text-ink-3">{t("noShifts")}</span>}
        </div>
      </section>

      <section className="overflow-hidden rounded-tile border border-line bg-surface">
        <header className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
          <IconButton label={t("prevWeek")} onClick={() => go({ week: addDaysTo(week, -7) })}>
            <ChevronRight className="size-5 ltr:rotate-180" aria-hidden />
          </IconButton>
          <span className="tabular text-sm font-semibold">
            {dayLabel(days[0])} – {dayLabel(days[6])}
          </span>
          <IconButton label={t("nextWeek")} onClick={() => go({ week: addDaysTo(week, 7) })}>
            <ChevronLeft className="size-5 ltr:rotate-180" aria-hidden />
          </IconButton>
          {!days.includes(today) && (
            <Button size="sm" variant="ghost" onClick={() => go({ week: null })}>
              {t("thisWeek")}
            </Button>
          )}
          <Button size="sm" variant="secondary" className="ms-auto rounded-full" start={<Copy className="size-4" aria-hidden />} onClick={() => setCopying(true)} disabled={!roster.length} data-action="copy-week">
            {t("copyWeek")}
          </Button>
        </header>
        {employees.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-ink-3">{t("noEmployees")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] border-collapse text-sm">
              <thead>
                <tr className="text-xs text-ink-3">
                  <th className="sticky start-0 z-10 bg-surface px-4 py-2 text-start font-semibold">{t("employee")}</th>
                  {days.map((d) => (
                    <th key={d} className={cn("px-1 py-2 font-semibold", d === today && "text-season-ink")}>
                      {dayLabel(d)}
                    </th>
                  ))}
                  <th className="px-3 py-2 font-semibold">{t("hoursWeek")}</th>
                </tr>
              </thead>
              <tbody>
                {employees.map((e) => (
                  <tr key={e.id} className="border-t border-line">
                    <th scope="row" className="sticky start-0 z-10 max-w-40 truncate bg-surface px-4 py-1.5 text-start font-semibold">
                      {e.name}
                    </th>
                    {days.map((d) => {
                      const r = at(e.id, d);
                      const s = r?.shiftId ? shifts.find((x) => x.id === r.shiftId) : null;
                      return (
                        <td key={d} className="p-1">
                          <button
                            type="button"
                            data-cell={`${e.id}:${d}`}
                            onClick={() => setCell({ employee: e, date: d })}
                            className={cn(
                              "flex min-h-12 w-full flex-col items-center justify-center rounded-control border px-1 text-center text-xs transition-colors",
                              !r && "border-dashed border-line text-ink-4 hover:border-line-strong hover:text-ink",
                              r?.kind === "shift" && "border-action/40 bg-action-soft",
                              r?.kind === "off" && "border-line bg-control text-ink-3",
                              r && r.kind !== "shift" && r.kind !== "off" && "border-info/40 bg-info-soft",
                            )}
                          >
                            {!r ? (
                              "+"
                            ) : r.kind === "shift" ? (
                              <>
                                <span className="max-w-full truncate font-semibold">{s?.name ?? t("kind_shift")}</span>
                                <bdi dir="ltr" className="tabular text-[10px] text-ink-2">
                                  {r.startMin !== null && r.endMin !== null ? `${clock(r.startMin)}–${clock(r.endMin)}` : ""}
                                </bdi>
                              </>
                            ) : (
                              t(`kind_${r.kind}`)
                            )}
                          </button>
                        </td>
                      );
                    })}
                    <td className="tabular px-3 text-center font-semibold">{hm(days.reduce((a, d) => a + (at(e.id, d) ? length(at(e.id, d)!) : 0), 0))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {cell && (
        <Dialog open onClose={() => setCell(null)} title={t("setDay", { name: cell.employee.name, day: dayLabel(cell.date) })}>
          <div className="flex flex-col gap-2">
            {active.length === 0 && <p className="text-sm text-ink-3">{t("noShifts")}</p>}
            {active.map((s) => (
              <Button key={s.id} variant={current?.shiftId === s.id ? "primary" : "secondary"} block disabled={busy} onClick={() => set("shift", s.id)} data-set={`shift:${s.id}`} className="justify-between">
                <span>{s.name}</span>
                <bdi dir="ltr" className="tabular">
                  {hours(s.startMin, s.endMin)}
                </bdi>
              </Button>
            ))}
            <div className="grid grid-cols-2 gap-2">
              {LEAVES.map((k) => (
                <Button key={k} variant={current?.kind === k ? "primary" : "secondary"} disabled={busy} onClick={() => set(k)} data-set={k}>
                  {t(`kind_${k}`)}
                </Button>
              ))}
            </div>
            {current && (
              <Button variant="ghost" disabled={busy} onClick={() => set("clear")} data-set="clear">
                {t("kind_clear")}
              </Button>
            )}
          </div>
        </Dialog>
      )}

      {copying && (
        <Dialog
          open
          onClose={() => setCopying(false)}
          title={t("copyWeek")}
          footer={
            <Button
              block
              loading={busy}
              data-action="confirm-copy"
              onClick={async () => {
                const res = await call<{ added: number }>("/api/hr/roster/copy", { body: { branchId, weekStart: week, weeks } });
                if (res) {
                  toast.success(t("copied", { n: res.added }));
                  setCopying(false);
                }
              }}
            >
              {t("save")}
            </Button>
          }
        >
          <Select aria-label={t("copyWeek")} value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
            {[1, 2, 4, 8, 12].map((n) => (
              <option key={n} value={n}>
                {n === 1 ? t("copy1") : t("copyN", { n })}
              </option>
            ))}
          </Select>
          <p className="mt-2 text-xs text-ink-3">{t("copyHint")}</p>
        </Dialog>
      )}

      {shift && <ShiftDialog key={shift === "new" ? "new" : shift.id} shift={shift === "new" ? null : shift} branchId={branchId} onClose={() => setShift(null)} />}
    </div>
  );
}

function ShiftDialog({ shift, branchId, onClose }: { shift: HrShift | null; branchId: number; onClose: () => void }) {
  const t = useT(hrDict);
  const { call, busy } = useAdminApi();
  const [name, setName] = useState(shift?.name ?? "");
  const [from, setFrom] = useState(shift ? clock(shift.startMin) : "08:00");
  const [to, setTo] = useState(shift ? clock(shift.endMin) : "16:00");
  const [stop, setStop] = useState(false);
  const valid = name.trim() && /^\d{2}:\d{2}$/.test(from) && /^\d{2}:\d{2}$/.test(to) && from !== to;
  return (
    <Dialog
      open
      onClose={onClose}
      title={shift ? t("editShift") : t("addShift")}
      footer={
        <Button
          block
          loading={busy}
          disabled={!valid}
          data-action="save-shift"
          onClick={async () => {
            const body = { name: name.trim(), startMin: toMin(from), endMin: toMin(to) };
            const ok = shift ? await call(`/api/hr/shifts/${shift.id}`, { method: "PATCH", body: { ...body, ...(stop ? { active: false } : {}) }, success: t("saved") }) : await call("/api/hr/shifts", { body: { ...body, branchId }, success: t("saved") });
            if (ok) onClose();
          }}
        >
          {t("save")}
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <Input label={t("shiftName")} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        <div className="grid grid-cols-2 gap-3">
          <Input type="time" label={t("shiftFrom")} value={from} onChange={(e) => setFrom(e.target.value)} />
          <Input type="time" label={t("shiftTo")} value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        {shift && (
          <>
            <p className="text-xs text-ink-3">{t("shiftNote")}</p>
            <Check checked={stop} onChange={setStop} label={t("shiftOff")} />
          </>
        )}
      </div>
    </Dialog>
  );
}
