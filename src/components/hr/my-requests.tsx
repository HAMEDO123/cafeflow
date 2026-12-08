"use client";

import { CalendarClock, CalendarDays, HeartPulse, Send, Wallet, type LucideIcon } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Badge, Button, Dialog, Input, useToast } from "@/components/ui";
import { errorMessage, errorsDict } from "@/i18n/dictionaries/errors";
import { hrDict } from "@/i18n/dictionaries/hr";
import { useT } from "@/i18n/client";
import { api } from "@/lib/api";
import { addDaysTo, localDate } from "@/lib/attendance-math";
import { cn } from "@/lib/cn";
import type { Portal } from "@/lib/portals";
import { newRequestId } from "@/lib/request-id";
import type { MyRequest } from "@/server/hr-requests";
import { REQUEST_TONE, useRequestText } from "./request-parts";

type Kind = MyRequest["kind"];
const KINDS: { key: Kind; icon: LucideIcon }[] = [
  { key: "annual", icon: CalendarDays },
  { key: "sick", icon: HeartPulse },
  { key: "unpaid", icon: Wallet },
  { key: "departure", icon: CalendarClock },
];
const toMin = (v: string) => (/^\d{2}:\d{2}$/.test(v) ? Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5)) : null);

/**
 * A person's leave and departure requests, for any staff portal: `open()` shows the sheet, `unseen`
 * counts decisions they haven't read, `onEvent()` is called when the stream says one changed.
 * `app` null = nobody to ask for (the owner).
 */
export function useMyRequests(app: Portal | null): { open: () => void; unseen: number; onEvent: () => void; sheet: ReactNode } {
  const t = useT(hrDict);
  const toast = useToast();
  const { what } = useRequestText();
  const [list, setList] = useState<MyRequest[] | null>(null);
  const [shown, setShown] = useState(false);
  const told = useRef(new Set<number>());
  const openRef = useRef(false);

  const load = useCallback(async () => {
    if (!app) return;
    try {
      const rows = await api<MyRequest[]>("/api/hr/requests/mine", { app });
      setList(rows);
      for (const r of rows) {
        if (!r.unseen || told.current.has(r.id)) continue;
        told.current.add(r.id);
        const title = t(r.status === "approved" ? "decidedApproved" : "decidedRejected", { what: what(r) });
        if (r.status === "approved") toast.success({ title, description: r.reviewNote ?? undefined, duration: 9000 });
        else toast.info({ title, description: r.reviewNote ?? undefined, duration: 9000 });
      }
      if (openRef.current && rows.some((r) => r.unseen)) void api("/api/hr/requests/mine", { method: "POST", app }).catch(() => null);
    } catch {
      /* signed out or offline: the next event or opening loads it */
    }
    // `what` is new on every render but says the same.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app, t, toast]);

  // A decision that is revoked later is told again.
  const onEvent = useCallback(() => {
    setList((rows) => {
      for (const r of rows ?? []) if (!r.unseen) told.current.delete(r.id);
      return rows;
    });
    void load();
  }, [load]);

  const first = useRef(false);
  useEffect(() => {
    if (first.current) return;
    first.current = true;
    void load();
  }, [load]);

  const open = () => {
    openRef.current = true;
    setShown(true);
    void load();
  };
  const close = () => {
    openRef.current = false;
    setShown(false);
    void load();
  };

  const sheet =
    app && shown ? (
      <Dialog open onClose={close} placement="auto" title={t("askLeave")} className="max-h-[92dvh]">
        <RequestForm app={app} owner={app === "manager"} onSent={load} />
        <MyList app={app} list={list} onChange={load} />
      </Dialog>
    ) : null;
  return { open, unseen: shown ? 0 : (list ?? []).filter((r) => r.unseen).length, onEvent, sheet };
}

function RequestForm({ app, owner, onSent }: { app: Portal; owner: boolean; onSent: () => void }) {
  const t = useT(hrDict);
  const te = useT(errorsDict);
  const toast = useToast();
  // Until 04:00 it is still the same working day.
  const today = localDate(Date.now() - 4 * 3600_000);
  const [kind, setKind] = useState<Kind>("annual");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [fromTime, setFromTime] = useState("");
  const [toTime, setToTime] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(newRequestId());
  const departure = kind === "departure";
  const min = kind === "sick" ? addDaysTo(today, -7) : today;
  const a = toMin(fromTime);
  const b = toMin(toTime);
  const ready = from !== "" && (departure ? a !== null && b !== null && a !== b : to !== "" && to >= from);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("/api/hr/requests", { app, body: { kind, fromDate: from, toDate: departure ? from : to, fromMin: departure ? a : null, toMin: departure ? b : null, note: note.trim() || null, requestId: requestId.current } });
      toast.success(t(owner ? "reqSentOwner" : "reqSent"));
      requestId.current = newRequestId();
      setFrom("");
      setTo("");
      setFromTime("");
      setToTime("");
      setNote("");
      onSent();
    } catch (err) {
      setError(errorMessage(te, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div role="radiogroup" aria-label={t("askLeave")} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {KINDS.map(({ key, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={kind === key}
            data-kind={key}
            onClick={() => {
              setKind(key);
              setError(null);
            }}
            className={cn("flex min-h-16 flex-col items-center justify-center gap-1.5 rounded-control border px-2 text-[13px] font-semibold transition-colors", kind === key ? "border-season bg-season-soft text-season-ink" : "border-line text-ink-2 hover:border-line-strong hover:text-ink")}
          >
            <Icon className="size-5" aria-hidden />
            {t(`kind_${key}`)}
          </button>
        ))}
      </div>
      {departure ? (
        <>
          <Input type="date" label={t("reqDay")} value={from} min={min} onChange={(e) => setFrom(e.target.value)} />
          <div className="grid grid-cols-2 gap-3">
            <Input type="time" label={t("reqFromTime")} value={fromTime} onChange={(e) => setFromTime(e.target.value)} />
            <Input type="time" label={t("reqToTime")} value={toTime} onChange={(e) => setToTime(e.target.value)} />
          </div>
          <p className="-mt-2 text-xs text-ink-3">{t("reqNightHint")}</p>
        </>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Input
            type="date"
            label={t("reqFrom")}
            value={from}
            min={min}
            onChange={(e) => {
              setFrom(e.target.value);
              if (!to || to < e.target.value) setTo(e.target.value);
            }}
          />
          <Input type="date" label={t("reqTo")} value={to} min={from || min} onChange={(e) => setTo(e.target.value)} />
        </div>
      )}
      <Input label={t("reqNote")} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      {error && (
        <p role="alert" className="rounded-control bg-danger-soft px-3 py-2 text-sm font-semibold text-danger-ink">
          {error}
        </p>
      )}
      <Button block size="lg" loading={busy} disabled={!ready} onClick={send} data-action="send-request" start={<Send className="size-4 rtl:-scale-x-100" aria-hidden />}>
        {t("reqSend")}
      </Button>
      <p className="-mt-2 text-center text-xs text-ink-3">{t(owner ? "reqGoesOwner" : "reqGoes")}</p>
    </div>
  );
}

function MyList({ app, list, onChange }: { app: Portal; list: MyRequest[] | null; onChange: () => void }) {
  const t = useT(hrDict);
  const te = useT(errorsDict);
  const toast = useToast();
  const { when } = useRequestText();
  const [busy, setBusy] = useState<number | null>(null);
  return (
    <section className="mt-6 border-t border-line pt-4">
      <h3 className="mb-2 text-[15px] font-bold">{t("myRequests")}</h3>
      {list === null ? (
        <div className="h-14 animate-pulse rounded-control bg-control" />
      ) : list.length === 0 ? (
        <p className="py-4 text-center text-sm text-ink-3">{t("noMyRequests")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          <AnimatePresence initial={false}>
            {list.map((r) => (
              <motion.li key={r.id} layout initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} data-my-request={r.id} data-status={r.status} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-semibold">
                    {t(`kind_${r.kind}`)} {r.unseen && <span className="ms-1 inline-block size-2 rounded-full bg-season align-middle" aria-hidden />}
                  </p>
                  <p className="tabular text-xs text-ink-2">{when(r)}</p>
                  {r.status !== "cancelled" && r.reviewNote && (
                    <p className="text-xs text-ink-3">
                      {r.reviewedBy ? `${r.reviewedBy}: ` : ""}
                      {r.reviewNote}
                    </p>
                  )}
                </div>
                <Badge tone={REQUEST_TONE[r.status]} size="md">
                  {t(`rs_${r.status}`)}
                </Badge>
                {r.status === "pending" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={busy === r.id}
                    data-action="withdraw"
                    onClick={async () => {
                      setBusy(r.id);
                      try {
                        await api(`/api/hr/requests/${r.id}`, { method: "DELETE", app });
                        toast.success(t("reqWithdrawn"));
                      } catch (err) {
                        toast.error(errorMessage(te, err));
                      }
                      setBusy(null);
                      onChange();
                    }}
                  >
                    {t("reqWithdraw")}
                  </Button>
                )}
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
    </section>
  );
}

/** Round header button of the phone apps, with a dot while there is an answer to read. */
export function MyRequestsButton({ onClick, unseen, className }: { onClick: () => void; unseen: number; className?: string }) {
  const t = useT(hrDict);
  return (
    <button type="button" onClick={onClick} aria-label={t("askLeave")} title={t("askLeave")} data-action="my-requests" className={cn("relative grid shrink-0 place-items-center rounded-full", className)}>
      <CalendarClock className="size-[18px]" aria-hidden />
      {unseen > 0 && <span className="absolute end-0 top-0 size-3 rounded-full border-2 border-bg bg-season" aria-hidden />}
    </button>
  );
}
