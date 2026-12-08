"use client";

import { CalendarCheck, Check, Undo2, X } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { IconButton, Select, useAdminApi } from "@/components/admin/ui";
import { Badge, Button, Dialog, Input } from "@/components/ui";
import { hrDict } from "@/i18n/dictionaries/hr";
import { useT } from "@/i18n/client";
import { addDaysTo } from "@/lib/attendance-math";
import { timeRange } from "@/lib/hr-requests";
import type { Role } from "@/lib/portals";
import type { HrEmployee } from "@/server/hr";
import type { RequestView } from "@/server/hr-requests";
import { REQUEST_TONE, useRequestText } from "./request-parts";
import { useSiteName, useWhen, type Site } from "./shared";

const JOB: Record<Role, "manager" | "cashier" | "waiter" | "barista" | "stock" | "baker"> = { owner: "manager", manager: "manager", cashier: "cashier", waiter: "waiter", barista: "barista", stock: "stock", kitchen: "baker" };
const NEW = "new";

/** Leave and departure requests: the ones to answer, then the answered ones. */
export function RequestsTab({ requests, employees, sites, branchId, owner, today }: { requests: RequestView[]; employees: HrEmployee[]; sites: Site[]; branchId: number | null; owner: boolean; today: string }) {
  const t = useT(hrDict);
  const siteName = useSiteName(sites);
  const when = useWhen();
  const { call, busy } = useAdminApi();
  const { when: dates, what } = useRequestText();
  const [acting, setActing] = useState<number | null>(null);
  const [rejecting, setRejecting] = useState<RequestView | null>(null);
  const [revoking, setRevoking] = useState<RequestView | null>(null);
  const [asking, setAsking] = useState<RequestView | null>(null);
  const waiting = requests.filter((r) => r.status === "pending");
  // The managers' own requests are the owner's to answer: first on the list.
  if (owner) waiting.sort((a, b) => Number(b.role === "manager") - Number(a.role === "manager"));
  const past = requests.filter((r) => r.status !== "pending");
  const site = (r: RequestView) => (branchId === null ? siteName(r.branchId) : null);

  const accept = async (r: RequestView, who: { employeeId?: number; createEmployee?: boolean } = {}) => {
    setActing(r.id);
    const ok = await call(`/api/hr/requests/${r.id}/decide`, { body: { approve: true, ...who }, success: t("reqAccepted") });
    setActing(null);
    return ok !== null;
  };

  return (
    <div className="flex flex-col gap-4">
      <section className="overflow-hidden rounded-tile border border-line bg-surface">
        <h2 className="border-b border-line px-4 py-3 text-base font-bold md:px-5">
          {t("waitingTitle")} <span className="tabular text-ink-3">({waiting.length})</span>
        </h2>
        {waiting.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <CalendarCheck className="mx-auto size-8 text-ink-4" aria-hidden />
            <p className="mt-3 font-bold">{t("waitingNone")}</p>
            <p className="mt-1 text-sm text-ink-3">{t("waitingNoneHint")}</p>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            <AnimatePresence initial={false}>
              {waiting.map((r) => (
                <motion.li key={r.id} layout exit={{ opacity: 0, x: 40, transition: { duration: 0.2 } }} data-request={r.id} className="flex flex-wrap items-start gap-x-4 gap-y-3 px-4 py-4 md:px-5">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-control text-base font-bold">{r.name.trim().charAt(0)}</span>
                  <div className="min-w-0 flex-1 basis-60">
                    <p className="text-[15px] font-bold">
                      {r.name}
                      <span className="ms-2 text-xs font-normal text-ink-3">{[t(`job_${JOB[r.role]}`), site(r)].filter(Boolean).join(" · ")}</span>
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                      <Badge tone={r.kind === "departure" ? "season" : "info"} size="md">
                        {t(`kind_${r.kind}`)}
                      </Badge>
                      <span className="tabular font-semibold">{dates(r)}</span>
                    </p>
                    {r.note && <p className="mt-1.5 text-sm text-ink-2">“{r.note}”</p>}
                    <p className="mt-1.5 text-xs text-ink-3">
                      {[
                        r.kind === "departure" ? (r.shift ? t("reqShiftIs", { h: timeRange(r.shift.startMin, r.shift.endMin) }) : t("reqNoShifts")) : r.shifts ? t("reqShifts", { n: r.shifts }) : t("reqNoShifts"),
                        t("reqAt", { at: when(r.createdAt) }),
                      ].join(" · ")}
                    </p>
                    {r.away.length > 0 && <p className="mt-1 text-xs font-semibold text-warning">{t("reqAway", { names: r.away.join("، ") })}</p>}
                    {owner && r.role !== "manager" && <p className="mt-1 text-xs text-ink-4">{t("reqForManager")}</p>}
                  </div>
                  <div className="flex w-full gap-2 sm:w-auto">
                    <Button
                      size="sm"
                      className="flex-1 sm:flex-none"
                      loading={busy && acting === r.id}
                      disabled={busy}
                      data-action="accept"
                      start={<Check className="size-4" aria-hidden />}
                      onClick={() => (r.employeeId === null ? setAsking(r) : void accept(r))}
                    >
                      {t("reqAccept")}
                    </Button>
                    <Button size="sm" variant="secondary" className="flex-1 sm:flex-none" disabled={busy} data-action="reject" start={<X className="size-4" aria-hidden />} onClick={() => setRejecting(r)}>
                      {t("reqReject")}
                    </Button>
                  </div>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}
      </section>

      {past.length > 0 && (
        <section className="overflow-hidden rounded-tile border border-line bg-surface">
          <h2 className="border-b border-line px-4 py-3 text-base font-bold md:px-5">{t("decidedTitle")}</h2>
          <ul className="divide-y divide-line">
            {past.map((r) => (
              <li key={r.id} data-decided={r.id} data-status={r.status} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 md:px-5">
                <div className="min-w-52 flex-1">
                  <p className="text-[14px] font-semibold">
                    {r.name}
                    {site(r) && <span className="ms-2 text-xs font-normal text-ink-3">{site(r)}</span>}
                  </p>
                  <p className="tabular text-xs text-ink-2">{what(r)}</p>
                </div>
                <p className="min-w-40 flex-1 text-xs text-ink-3">{[r.reviewedBy, r.reviewedAt ? when(r.reviewedAt) : null, r.reviewNote].filter(Boolean).join(" · ")}</p>
                <Badge tone={REQUEST_TONE[r.status]} size="md">
                  {t(`rs_${r.status}`)}
                </Badge>
                {r.status === "approved" && (owner || r.fromDate >= addDaysTo(today, -7)) ? (
                  <IconButton label={`${t("reqRevoke")} · ${r.name}`} onClick={() => setRevoking(r)}>
                    <Undo2 className="size-4 rtl:-scale-x-100" aria-hidden />
                  </IconButton>
                ) : (
                  <span className="size-11" aria-hidden />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {rejecting && (
        <ReasonDialog
          title={t("reqRejectTitle", { name: rejecting.name })}
          summary={what(rejecting)}
          action={t("reqReject")}
          onClose={() => setRejecting(null)}
          onSubmit={(note) => call(`/api/hr/requests/${rejecting.id}/decide`, { body: { approve: false, note }, success: t("reqRejected") })}
        />
      )}
      {revoking && (
        <ReasonDialog
          title={t("reqRevokeTitle", { name: revoking.name })}
          summary={what(revoking)}
          hint={t("reqRevokeHint")}
          action={t("reqRevoke")}
          onClose={() => setRevoking(null)}
          onSubmit={(note) => call(`/api/hr/requests/${revoking.id}/revoke`, { body: { note }, success: t("reqRevoked") })}
        />
      )}
      {asking && <WhoDialog request={asking} employees={employees.filter((e) => e.active && e.staffId === null && e.branchId === asking.branchId)} busy={busy} onClose={() => setAsking(null)} onPick={async (who) => (await accept(asking, who)) && setAsking(null)} />}
    </div>
  );
}

function ReasonDialog({ title, summary, hint, action, onClose, onSubmit }: { title: string; summary: string; hint?: string; action: string; onClose: () => void; onSubmit: (note: string) => Promise<unknown> }) {
  const t = useT(hrDict);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      footer={
        <Button
          variant="danger"
          block
          loading={busy}
          disabled={note.trim().length < 2}
          data-action="confirm-reason"
          onClick={async () => {
            setBusy(true);
            const ok = await onSubmit(note.trim());
            setBusy(false);
            if (ok !== null) onClose();
          }}
        >
          {action}
        </Button>
      }
    >
      <p className="tabular mb-3 text-sm text-ink-2">{summary}</p>
      <Input label={t("reqRejectReason")} hint={hint} value={note} maxLength={300} autoFocus onChange={(e) => setNote(e.target.value)} />
    </Dialog>
  );
}

/** First request of a sign-in that isn't linked to an employee yet: whose roster does it go on? */
function WhoDialog({ request, employees, busy, onClose, onPick }: { request: RequestView; employees: HrEmployee[]; busy: boolean; onClose: () => void; onPick: (who: { employeeId?: number; createEmployee?: boolean }) => void }) {
  const t = useT(hrDict);
  const [who, setWho] = useState(employees.length ? "" : NEW);
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("reqWho")}
      footer={
        <Button block loading={busy} disabled={!who} data-action="confirm-who" onClick={() => onPick(who === NEW ? { createEmployee: true } : { employeeId: Number(who) })}>
          {t("reqAccept")}
        </Button>
      }
    >
      <p className="mb-3 text-sm text-ink-2">{t("reqWhoHint", { name: request.name })}</p>
      <Select label={t("employee")} value={who} onChange={(e) => setWho(e.target.value)}>
        <option value="">{t("chooseEmployee")}</option>
        <option value={NEW}>{t("reqWhoNew", { name: request.name })}</option>
        {employees.map((e) => (
          <option key={e.id} value={e.id}>
            {e.name}
          </option>
        ))}
      </Select>
    </Dialog>
  );
}
