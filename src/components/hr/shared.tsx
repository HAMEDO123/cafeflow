"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Select, useAdminApi } from "@/components/admin/ui";
import { Badge, Button, Dialog, Input, type BadgeTone } from "@/components/ui";
import { hrDict } from "@/i18n/dictionaries/hr";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { clock, type DayStatus } from "@/lib/attendance-math";

export type Site = { id: number; nameAr: string; nameEn: string };
export type Tab = "today" | "requests" | "roster" | "reports" | "people" | "devices";

const TONE: Record<DayStatus, BadgeTone> = { none: "neutral", upcoming: "neutral", notArrived: "warning", working: "success", out: "info", done: "success", missing: "warning", absent: "danger", off: "neutral", leave: "info" };

export function StatusBadge({ status, kind }: { status: DayStatus; kind?: "shift" | "off" | "annual" | "sick" | "unpaid" | null }) {
  const t = useT(hrDict);
  const label = status === "leave" && kind && kind !== "shift" ? t(`kind_${kind}`) : t(`st_${status}`);
  return <Badge tone={TONE[status]}>{label}</Badge>;
}

export function useSiteName(sites: Site[]) {
  const { locale } = useLocale();
  return (id: number | null) => {
    const s = sites.find((x) => x.id === id);
    return s ? pick(s, "name", locale) : "—";
  };
}

/** Changes query parameters of the HR page, keeping the others. */
export function useQuery() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const href = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) p.delete(k);
      else p.set(k, v);
    }
    const qs = p.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };
  return { href, go: (patch: Record<string, string | null>) => router.push(href(patch), { scroll: false }) };
}

/** Weekday + day of an ISO date. */
export function useDayLabel() {
  const { locale } = useLocale();
  const f = new Intl.DateTimeFormat(locale === "ar" ? "ar-JO-u-nu-latn" : "en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  return (d: string) => f.format(new Date(`${d}T00:00:00Z`));
}

export const hours = (start: number, end: number) => `${clock(start)} – ${clock(end)}`;

/** Connected = the device called within the last 3 minutes. */
export const isOnline = (lastSeenAt: string | null, now: number) => lastSeenAt !== null && now - Date.parse(lastSeenAt) < 3 * 60_000;

export function useWhen() {
  const { locale } = useLocale();
  const f = new Intl.DateTimeFormat(locale === "ar" ? "ar-JO-u-nu-latn" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Amman" });
  return (iso: string) => f.format(new Date(iso));
}

export function ManualPunchDialog({ employee, date, today, onClose }: { employee: { id: number; name: string }; date: string; today: string; onClose: () => void }) {
  const t = useT(hrDict);
  const { call, busy } = useAdminApi();
  const [d, setD] = useState(date);
  const [time, setTime] = useState("");
  const [note, setNote] = useState("");
  const ok = d && /^\d{2}:\d{2}$/.test(time) && note.trim().length >= 2;
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("punchFor", { name: employee.name })}
      footer={
        <Button
          block
          loading={busy}
          disabled={!ok}
          data-action="save-punch"
          onClick={async () => {
            if (await call("/api/hr/punches", { body: { employeeId: employee.id, date: d, time, note: note.trim() }, success: t("saved") })) onClose();
          }}
        >
          {t("save")}
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <Input type="date" label={t("date")} value={d} max={today} onChange={(e) => setD(e.target.value)} />
          <Input type="time" label={t("time")} value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
        <Input label={t("reason")} hint={t("reasonHint")} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        <p className="text-xs text-ink-3">{t("punchHint")}</p>
      </div>
    </Dialog>
  );
}

export function SiteSelect({ sites, value, onChange, label, emptyLabel }: { sites: Site[]; value: number | null; onChange: (id: number | null) => void; label?: string; emptyLabel?: string }) {
  const t = useT(hrDict);
  const { locale } = useLocale();
  return (
    <Select label={label} aria-label={label ?? t("branch")} value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)} className="min-w-48">
      {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
      {sites.map((s) => (
        <option key={s.id} value={s.id}>
          {pick(s, "name", locale)}
        </option>
      ))}
    </Select>
  );
}
