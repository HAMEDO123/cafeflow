"use client";

import { Link2Off, Pencil, Plus } from "@/components/ui/icons";
import { useState } from "react";
import { Check, IconButton, Select, useAdminApi, useConfirm } from "@/components/admin/ui";
import { Badge, Button, Dialog, Input } from "@/components/ui";
import { hrDict } from "@/i18n/dictionaries/hr";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { isJob, jobLabel, JOBS } from "@/lib/jobs";
import type { DeviceUserView, HrEmployee } from "@/server/hr";
import type { AccountView } from "@/server/hr-requests";
import { SiteSelect, useQuery, useSiteName, useWhen, type Site } from "./shared";

export function PeopleTab({ employees, users, accounts, sites, branchId, owner }: { employees: HrEmployee[]; users: DeviceUserView[]; accounts: AccountView[]; sites: Site[]; branchId: number | null; owner: boolean }) {
  const t = useT(hrDict);
  const siteName = useSiteName(sites);
  const { go } = useQuery();
  const [editing, setEditing] = useState<HrEmployee | "new" | null>(null);
  const { call } = useAdminApi();
  const { confirm, dialog } = useConfirm();
  const unlinked = users.filter((u) => u.employeeId === null);
  // Jobs someone typed before are offered next time.
  const typedJobs = [...new Set(employees.map((e) => e.jobTitle).filter((j): j is string => !!j && !isJob(toJob(j))))].sort();

  return (
    <div className="flex flex-col gap-4">
      {unlinked.length > 0 && (
        <section className="overflow-hidden rounded-tile border border-season/50 bg-surface">
          <header className="border-b border-line px-4 py-3 md:px-5">
            <h2 className="text-base font-bold">
              {t("unlinkedTitle")} <span className="tabular text-season-ink">({unlinked.length})</span>
            </h2>
            <p className="mt-0.5 text-xs text-ink-3">{t("unlinkedHint")}</p>
          </header>
          <ul className="divide-y divide-line">
            {unlinked.map((u) => (
              <LinkRow key={`${u.deviceId}:${u.code}`} user={u} employees={employees.filter((e) => e.active && (owner || e.branchId === u.branchId))} site={siteName(u.branchId)} showSite={branchId === null} />
            ))}
          </ul>
        </section>
      )}

      <section className="overflow-hidden rounded-tile border border-line bg-surface">
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 md:px-5">
          <h2 className="text-base font-bold">
            {t("tab_people")} <span className="tabular text-ink-3">({employees.filter((e) => e.active).length})</span>
          </h2>
          <Button size="sm" start={<Plus className="size-4" aria-hidden />} onClick={() => setEditing("new")} data-action="new-employee">
            {t("addEmployee")}
          </Button>
        </header>
        {employees.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-ink-3">{t("noEmployeesHint")}</p>
        ) : (
          <ul className="divide-y divide-line">
            {employees.map((e) => {
              const codes = users.filter((u) => u.employeeId === e.id);
              return (
                <li key={e.id} data-person={e.id} className={cn("flex flex-wrap items-center gap-3 px-4 py-2.5 md:px-5", !e.active && "opacity-55")}>
                  <button type="button" onClick={() => go({ tab: "reports", employee: String(e.id) })} className="flex min-w-44 flex-1 items-center gap-3 text-start">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-control text-[15px] font-bold">{e.name.trim().charAt(0)}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-[15px] font-semibold hover:underline">{e.name}</span>
                      <span className="block truncate text-xs text-ink-3">{[branchId === null ? siteName(e.branchId) : null, jobLabel(t, e.jobTitle), e.phone].filter(Boolean).join(" · ") || "—"}</span>
                    </span>
                  </button>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {codes.map((u) => (
                      <span key={`${u.deviceId}:${u.code}`} className="flex items-center gap-1">
                        <Badge tone="success">{t("code", { code: u.code })}</Badge>
                        {owner && (
                          <IconButton
                            label={`${t("unlink")} · ${t("code", { code: u.code })}`}
                            onClick={async () => {
                              if (await confirm({ title: `${t("unlink")} · ${e.name} · ${t("code", { code: u.code })}`, danger: true })) await call("/api/hr/link", { body: { deviceId: u.deviceId, code: u.code, employeeId: null }, success: t("saved") });
                            }}
                          >
                            <Link2Off className="size-4" aria-hidden />
                          </IconButton>
                        )}
                      </span>
                    ))}
                    {codes.length === 0 && <Badge tone="neutral">{t("notLinked")}</Badge>}
                    {!e.active && <Badge tone="neutral">{t("inactive")}</Badge>}
                  </div>
                  <IconButton label={`${t("editEmployee")} · ${e.name}`} onClick={() => setEditing(e)}>
                    <Pencil className="size-4" aria-hidden />
                  </IconButton>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {editing && <EmployeeDialog key={editing === "new" ? "new" : editing.id} typedJobs={typedJobs} employee={editing === "new" ? null : editing} accounts={accounts.filter((a) => !employees.some((e) => e.staffId === a.id && (editing === "new" || e.id !== editing.id)))} sites={sites} branchId={branchId} owner={owner} onClose={() => setEditing(null)} />}
      {dialog}
    </div>
  );
}

function LinkRow({ user, employees, site, showSite }: { user: DeviceUserView; employees: HrEmployee[]; site: string; showSite: boolean }) {
  const t = useT(hrDict);
  const when = useWhen();
  const { call, busy } = useAdminApi();
  const link = (body: { employeeId: number | null; createName?: string }) => call("/api/hr/link", { body: { deviceId: user.deviceId, code: user.code, ...body }, success: t("saved") });
  return (
    <li data-unlinked={user.code} className="flex flex-wrap items-center gap-3 px-4 py-2.5 md:px-5">
      <div className="min-w-44 flex-1">
        <p className="text-[15px] font-semibold">
          {user.name ?? t("code", { code: user.code })}
          {user.name && <span className="ms-2 text-xs font-normal text-ink-3">{t("code", { code: user.code })}</span>}
        </p>
        <p className="tabular text-xs text-ink-3">{[showSite ? site : null, t("punchCount", { n: user.punches }), user.lastAt ? when(user.lastAt) : null].filter(Boolean).join(" · ")}</p>
      </div>
      <Select aria-label={t("chooseEmployee")} value="" disabled={busy} onChange={(e) => e.target.value && void link({ employeeId: Number(e.target.value) })} className="w-52">
        <option value="">{t("chooseEmployee")}</option>
        {employees.map((e) => (
          <option key={e.id} value={e.id}>
            {e.name}
          </option>
        ))}
      </Select>
      {user.name && (
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => link({ employeeId: null, createName: user.name! })} data-action="create-from">
          {t("createFrom")}
        </Button>
      )}
    </li>
  );
}

/** A job typed by its name ("كاشير", "Cashier") is the option of that name. */
const toJob = (text: string): string => JOBS.find((j) => [hrDict.ar[`job_${j}`], hrDict.en[`job_${j}`].toLowerCase()].includes(text.trim().toLowerCase())) ?? text;

/** Not a job: the choice that opens a text field. */
const OTHER = "__other";

function EmployeeDialog({ employee, typedJobs, accounts, sites, branchId, owner, onClose }: { employee: HrEmployee | null; typedJobs: string[]; accounts: AccountView[]; sites: Site[]; branchId: number | null; owner: boolean; onClose: () => void }) {
  const t = useT(hrDict);
  const { call, busy } = useAdminApi();
  const [name, setName] = useState(employee?.name ?? "");
  const [job, setJob] = useState(toJob(employee?.jobTitle ?? ""));
  const [typing, setTyping] = useState(false);
  const [phone, setPhone] = useState(employee?.phone ?? "");
  const [site, setSite] = useState<number | null>(employee?.branchId ?? branchId ?? sites[0]?.id ?? null);
  const [active, setActive] = useState(employee?.active ?? true);
  const [account, setAccount] = useState<number | null>(employee?.staffId ?? null);
  const offered = accounts.filter((a) => a.branchId === null || a.branchId === site);
  const staffId = offered.some((a) => a.id === account) || account === employee?.staffId ? account : null;
  return (
    <Dialog
      open
      onClose={onClose}
      title={employee ? t("editEmployee") : t("addEmployee")}
      footer={
        <Button
          block
          loading={busy}
          disabled={!name.trim() || site === null || (typing && !job.trim())}
          data-action="save-employee"
          onClick={async () => {
            const body = { name: name.trim(), jobTitle: toJob(job.trim()), phone: phone.trim(), ...(owner || !employee ? { branchId: site } : {}), ...(staffId !== (employee?.staffId ?? null) ? { staffId } : {}) };
            const ok = employee ? await call(`/api/hr/employees/${employee.id}`, { method: "PATCH", body: { ...body, active }, success: t("saved") }) : await call("/api/hr/employees", { body, success: t("saved") });
            if (ok) onClose();
          }}
        >
          {t("save")}
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <Input label={t("employee")} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        {owner && <SiteSelect label={t("branch")} sites={sites} value={site} onChange={setSite} />}
        <div className="grid grid-cols-2 gap-3">
          <Select
            label={t("jobTitle")}
            value={typing ? OTHER : job}
            onChange={(e) => {
              setTyping(e.target.value === OTHER);
              setJob(e.target.value === OTHER ? "" : e.target.value);
            }}
          >
            <option value="">{t("jobNone")}</option>
            {JOBS.map((j) => (
              <option key={j} value={j}>
                {t(`job_${j}`)}
              </option>
            ))}
            {typedJobs.map((j) => (
              <option key={j} value={j}>
                {j}
              </option>
            ))}
            <option value={OTHER}>{t("jobOther")}</option>
          </Select>
          <Input label={t("phone")} value={phone} maxLength={30} inputMode="tel" dir="ltr" onChange={(e) => setPhone(e.target.value)} />
        </div>
        {typing && <Input label={t("jobOtherName")} value={job} maxLength={60} autoFocus onChange={(e) => setJob(e.target.value)} />}
        <div>
          <Select label={t("loginAccount")} value={staffId ?? ""} data-field="account" onChange={(e) => setAccount(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{t("loginNone")}</option>
            {staffId !== null && !offered.some((a) => a.id === staffId) && <option value={staffId}>{employee?.name}</option>}
            {offered.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
          <p className="mt-1.5 text-xs text-ink-3">{t("loginAccountHint")}</p>
        </div>
        {employee && <Check checked={active} onChange={setActive} label={t("activeLabel")} />}
      </div>
    </Dialog>
  );
}
