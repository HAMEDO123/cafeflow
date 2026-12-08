import { headers } from "next/headers";
import { DevicesTab } from "@/components/hr/devices-tab";
import { HrFrame } from "@/components/hr/hr-frame";
import { PeopleTab } from "@/components/hr/people-tab";
import { ReportsTab } from "@/components/hr/reports-tab";
import { RosterTab } from "@/components/hr/roster-tab";
import { RequestsTab } from "@/components/hr/requests-tab";
import type { Tab } from "@/components/hr/shared";
import { TodayTab } from "@/components/hr/today-tab";
import { actorFromSession } from "@/server/auth";
import { requirePanel, type Panel } from "@/server/admin-auth";
import { listAccounts, listRequests, pendingRequests } from "@/server/hr-requests";
import { attendance, employeePunches, hrScope, listDevices, listDeviceUsers, listEmployees, listRoster, listShifts } from "@/server/hr";
import { inventorySites } from "@/server/stock-reports";
import { addDays, businessDate } from "@/server/time";

type Search = Promise<{ tab?: string; branch?: string; date?: string; week?: string; from?: string; to?: string; employee?: string }>;

const isDay = (v: string | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
/** Sunday of the week a date is in. */
const weekOf = (day: string) => addDays(day, -new Date(`${day}T00:00:00Z`).getUTCDay());

/**
 * HR (owner: every branch, plus the attendance devices) / Attendance (branch manager: their branch).
 * Tabs: today, requests, roster, reports, employees, devices.
 */
export async function HrPage({ panel, searchParams }: { panel: Panel; searchParams: Search }) {
  const sp = await searchParams;
  const session = await requirePanel(panel);
  const actor = actorFromSession(session);
  const scope = hrScope(actor);
  const owner = session.role === "owner";
  const allSites = (await inventorySites()).map((s) => ({ id: s.id, nameAr: s.nameAr, nameEn: s.nameEn }));
  const tabs: Tab[] = ["today", "requests", "roster", "reports", "people", ...(owner ? (["devices"] as const) : [])];
  const tab = tabs.find((x) => x === sp.tab) ?? "today";
  const picked = scope ?? allSites.find((s) => String(s.id) === sp.branch)?.id ?? null;
  const branchId = tab === "roster" ? (picked ?? allSites[0].id) : picked;
  const today = businessDate();
  const now = Date.now();

  const pending = await pendingRequests(actor);
  let body;
  if (tab === "today") {
    const date = isDay(sp.date) && sp.date <= today ? sp.date : today;
    const [two, devices, users] = await Promise.all([attendance(branchId, addDays(date, -1), date), listDevices(branchId), listDeviceUsers(branchId)]);
    // After 04:00 someone may still be on last night's shift: keep showing it until they leave.
    const rows = two.map((r) => {
      const [before, now] = r.days;
      const nightShift = date === today && before.status === "working" && now.punches === 0;
      return { ...r, days: [nightShift ? before : now] };
    });
    body = <TodayTab rows={rows} sites={allSites} branchId={branchId} devices={owner ? devices : devices.map((d) => ({ ...d, serial: "", lastIp: null, firmware: null }))} unlinked={users.filter((u) => u.employeeId === null).length} date={date} today={today} now={now} />;
  } else if (tab === "requests") {
    const [requests, employees] = await Promise.all([listRequests(actor, branchId), listEmployees(branchId)]);
    body = <RequestsTab requests={requests} employees={employees} sites={allSites} branchId={branchId} owner={owner} today={today} />;
  } else if (tab === "roster") {
    const week = weekOf(isDay(sp.week) ? sp.week : today);
    const [employees, shifts, roster] = await Promise.all([listEmployees(branchId), listShifts(branchId), listRoster(branchId, week, addDays(week, 6))]);
    body = <RosterTab employees={employees.filter((e) => e.active)} shifts={shifts} roster={roster} branchId={branchId!} week={week} today={today} />;
  } else if (tab === "reports") {
    let to = isDay(sp.to) && sp.to <= today ? sp.to : today;
    let from = isDay(sp.from) ? sp.from : `${today.slice(0, 7)}-01`;
    if (from > to) [from, to] = [to, from];
    if (from < addDays(to, -365)) from = addDays(to, -365);
    const rows = await attendance(branchId, from, to);
    const employeeId = Number(sp.employee);
    // Only someone in the rows above (already limited to what this person may see).
    const row = sp.employee ? ((await attendance(scope, from, to, employeeId)).find((r) => r.employee.id === employeeId) ?? null) : null;
    const detail = row ? { row, punches: await employeePunches(row.employee.id, from, to) } : null;
    body = <ReportsTab rows={rows} sites={allSites} branchId={branchId} from={from} to={to} today={today} detail={detail} />;
  } else if (tab === "people") {
    const [employees, users, accounts] = await Promise.all([listEmployees(branchId), listDeviceUsers(branchId), listAccounts(scope)]);
    body = <PeopleTab employees={employees} users={users} accounts={accounts} sites={allSites} branchId={branchId} owner={owner} />;
  } else {
    const host = (await headers()).get("host") ?? "";
    // Devices reach the public address, not this PC's localhost.
    const server = /^(localhost|127\.|\d+\.)/.test(host) ? (process.env.PUBLIC_HOST ?? "example.com") : host;
    body = <DevicesTab devices={await listDevices(null)} sites={allSites} server={server} now={now} />;
  }

  return (
    <HrFrame tab={tab} tabs={tabs} owner={owner} sites={allSites} branchId={branchId} needsBranch={tab === "roster"} pending={pending}>
      {body}
    </HrFrame>
  );
}
