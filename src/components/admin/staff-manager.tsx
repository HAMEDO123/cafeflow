"use client";

import { KeyRound, Pencil, Plus } from "@/components/ui/icons";
import { motion } from "motion/react";
import { useState } from "react";
import { Badge, Button, Dialog, Input } from "@/components/ui";
import { adminDict } from "@/i18n/dictionaries/admin";
import { commonDict } from "@/i18n/dictionaries/common";
import { portalsDict } from "@/i18n/dictionaries/portals";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { fadeUp, stagger } from "@/lib/motion";
import { EXTRA_PORTALS, MAIN_PORTAL, PORTAL_PATH, PORTAL_ROLE, PORTAL_SITES, portalsOf, type Portal, type Role } from "@/lib/portals";
import { PortalIcon } from "@/components/portal/portal-meta";
import type { BranchOption } from "./branch-select";
import { DeviceLinks, type DeviceLinkBranch } from "./device-links";
import { Check, IconButton, PageHeader, Select, useAdminApi } from "./ui";

export type StaffRow = { id: number; name: string; role: Role; branchId: number | null; active: boolean; portals: string[]; email: string | null; hasPin: boolean; createdAt: string };

/** Portals on the staff page, in the order of a branch. */
const STAFF_PORTALS: Portal[] = ["manager", "pos", "waiter", "bar", "stock", "bakery", "admin"];
const ROLES: Role[] = ["cashier", "waiter", "barista", "stock", "kitchen", "manager", "owner"];
const ROLE_TONE = { owner: "season", manager: "info", cashier: "success", waiter: "neutral", barista: "warning", stock: "tag", kitchen: "warning" } as const;

export type StaffBranch = BranchOption & { active: boolean; kind: "store" | "kitchen" };
/** A new member: the branch or portal whose "add" button was pressed (undefined = the page's button). */
type Draft = { newAt: number | undefined; role?: Role };
type Group = { key: string; portal?: Portal; title: string; hint: string | null; people: StaffRow[]; add: Draft | null };

/** Order inside a branch: manager, cashiers, waiters, bakery; people who left go last. */
const ROLE_ORDER: Role[] = ["owner", "manager", "cashier", "waiter", "barista", "stock", "kitchen"];
const byRole = (a: StaffRow, b: StaffRow) => Number(b.active) - Number(a.active) || ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.name.localeCompare(b.name, "ar");

/** Staff, grouped by the portal they work in or by branch. */
export function StaffManager({ staff, branches, meId, devices, pinned }: { staff: StaffRow[]; branches: StaffBranch[]; meId: number; devices: DeviceLinkBranch[]; pinned: { nameAr: string; nameEn: string } | null }) {
  const t = useT(adminDict);
  const tp = useT(portalsDict);
  const { locale } = useLocale();
  const [view, setView] = useState<"portal" | "branch" | "devices">("portal");
  const [editing, setEditing] = useState<StaffRow | Draft | null>(null);
  const [pinFor, setPinFor] = useState<StaffRow | null>(null);
  const branchName = (id: number | null) => {
    const b = branches.find((x) => x.id === id);
    return b ? pick(b, "name", locale) : t("allBranches");
  };

  const groups: Group[] =
    view === "portal"
      ? STAFF_PORTALS.map((p) => ({
          key: p,
          portal: p,
          title: tp("portal", { name: tp(`name_${p}`) }),
          hint: PORTAL_PATH[p],
          people: staff.filter((s) => portalsOf(s.role, s.portals).includes(p)),
          add: { newAt: p === "bakery" ? branches.find((b) => b.kind === "kitchen")?.id : undefined, role: PORTAL_ROLE[p] },
        }))
      : [
          { key: "all", title: t("allBranches"), hint: t("allBranchesStaffHint"), people: staff.filter((s) => s.branchId === null), add: null },
          ...branches
            .filter((b) => b.active || staff.some((s) => s.branchId === b.id))
            .map((b) => ({ key: String(b.id), title: pick(b, "name", locale), hint: null, people: staff.filter((s) => s.branchId === b.id), add: { newAt: b.id } })),
        ];

  return (
    <>
      <PageHeader
        title={t("staffTitle")}
        subtitle={t("staffSubtitle")}
        actions={
          <Button start={<Plus className="size-4" aria-hidden />} onClick={() => setEditing({ newAt: undefined })}>
            {t("addStaff")}
          </Button>
        }
      />
      <div className="mb-4 inline-flex rounded-full border border-line bg-surface p-1" role="group" aria-label={t("staffTitle")}>
        {(["portal", "branch", "devices"] as const).map((v) => (
          <button key={v} type="button" data-view={v} aria-pressed={view === v} onClick={() => setView(v)} className={cn("min-h-10 rounded-full px-3.5 text-sm font-semibold sm:px-5", view === v ? "bg-season text-white" : "text-ink-2 hover:text-ink")}>
            {t(v === "portal" ? "byPortal" : v === "branch" ? "byBranchView" : "deviceLinks")}
          </button>
        ))}
      </div>
      {view === "devices" && <DeviceLinks branches={devices} pinned={pinned} />}
      {view !== "devices" && <motion.div key={view} variants={stagger(0.04)} initial="hidden" animate="show" className="grid items-start gap-4 lg:grid-cols-2">
        {groups.map((g) => (
          <motion.section key={g.key} variants={fadeUp} data-group={g.key} className={cn("overflow-hidden rounded-tile border border-line bg-surface", g.key === "all" && "lg:col-span-2")}>
            <header className="flex items-center gap-3 border-b border-line px-4 py-2 md:px-5">
              {g.portal && <PortalIcon portal={g.portal} className="size-9 rounded-[10px]" />}
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-base font-bold">
                  {g.title} <span className="tabular text-sm font-normal text-ink-3">({g.people.filter((s) => s.active).length})</span>
                </h2>
                {g.hint && (
                  <p className="text-xs text-ink-3">
                    <bdi>{g.hint}</bdi>
                  </p>
                )}
              </div>
              {g.add && (
                <IconButton label={`${t("addStaff")} · ${g.title}`} onClick={() => setEditing(g.add)}>
                  <Plus className="size-4" aria-hidden />
                </IconButton>
              )}
            </header>
            {g.people.length === 0 ? (
              <p className="px-5 py-4 text-sm text-ink-3">{t(g.portal ? "noStaffPortal" : "noStaffHere")}</p>
            ) : (
              <ul className="divide-y divide-line">
                {[...g.people].sort(byRole).map((s) => {
                  const extra = portalsOf(s.role, s.portals).filter((p) => p !== MAIN_PORTAL[s.role]);
                  const visiting = g.portal !== undefined && g.portal !== MAIN_PORTAL[s.role];
                  return (
                    <li key={s.id} data-staff={s.id} className={cn("flex items-center gap-3 px-4 py-2.5 md:px-5", !s.active && "opacity-55")}>
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-control text-[15px] font-bold">{s.name.trim().charAt(0)}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] font-semibold">
                          {s.name} {s.id === meId && <span className="text-xs font-normal text-ink-3">· {t("you")}</span>}
                        </p>
                        <p className="truncate text-xs text-ink-3">
                          {g.portal && s.role !== "owner" ? `${branchName(s.branchId)} · ` : ""}
                          <bdi>{s.email ?? (s.hasPin ? "PIN ••••" : t("noPin"))}</bdi>
                        </p>
                      </div>
                      <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                        {(!g.portal || visiting) && (
                          <Badge tone={ROLE_TONE[s.role]} size="md">
                            {t(`role_${s.role}`)}
                          </Badge>
                        )}
                        {visiting && <Badge tone="neutral">{t("extraPortal")}</Badge>}
                        {!visiting &&
                          extra.map((p) => (
                            <Badge key={p} tone="neutral">
                              + {tp(`name_${p}`)}
                            </Badge>
                          ))}
                        {!s.active && <Badge tone="neutral">{t("inactive")}</Badge>}
                      </div>
                      <div className="flex shrink-0">
                        <IconButton label={`${t("resetPin")} · ${s.name}`} onClick={() => setPinFor(s)}>
                          <KeyRound className="size-4" aria-hidden />
                        </IconButton>
                        <IconButton label={`${t("editStaff")} · ${s.name}`} onClick={() => setEditing(s)}>
                          <Pencil className="size-4" aria-hidden />
                        </IconButton>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </motion.section>
        ))}
      </motion.div>}

      <StaffDialog key={`staff-${editing === null ? "none" : "newAt" in editing ? `new-${editing.newAt ?? ""}-${editing.role ?? ""}` : editing.id}`} staff={editing} branches={branches} onClose={() => setEditing(null)} />
      <PinDialog key={`pin-${pinFor?.id ?? "none"}`} staff={pinFor} onClose={() => setPinFor(null)} />
    </>
  );
}

function StaffDialog({ staff, branches, onClose }: { staff: StaffRow | Draft | null; branches: StaffBranch[]; onClose: () => void }) {
  const t = useT(adminDict);
  const tc = useT(commonDict);
  const { locale } = useLocale();
  const { call, busy } = useAdminApi();
  const existing = staff && !("newAt" in staff) ? staff : null;
  const draft = staff && "newAt" in staff ? staff : null;
  const newAt = draft?.newAt;
  const [name, setName] = useState(existing?.name ?? "");
  const [role, setRole] = useState<Role>(existing?.role ?? draft?.role ?? (branches.find((b) => b.id === newAt)?.kind === "kitchen" ? "kitchen" : "cashier"));
  const [branchId, setBranchId] = useState<number | null>(existing ? existing.branchId : (newAt ?? null));
  const [active, setActive] = useState(existing?.active ?? true);
  const [extra, setExtra] = useState<string[]>(existing?.portals ?? []);
  const [pin, setPin] = useState("");
  const [email, setEmail] = useState(existing?.email ?? "");
  const [password, setPassword] = useState("");
  const tp = useT(portalsDict);
  const isOwner = role === "owner";
  const kitchen = branches.find((b) => b.id === branchId)?.kind === "kitchen";
  // A portal only opens at its kind of site.
  const siteOk = isOwner || branchId === null || role === "manager" || (role === "kitchen") === kitchen;

  const valid = name.trim() && siteOk && (existing || isOwner || branchId !== null) && (existing || isOwner || /^\d{4}$/.test(pin)) && (!isOwner || (email.trim() && (existing?.role === "owner" || password.length >= 8)));

  const submit = async () => {
    if (!valid) return;
    const body = {
      name: name.trim(),
      role,
      branchId: isOwner ? null : branchId,
      active,
      portals: isOwner ? [] : extra.filter((p) => p !== MAIN_PORTAL[role]),
      ...(isOwner ? { email: email.trim(), password } : {}),
      ...(!existing && !isOwner ? { pin } : {}),
    };
    const out = existing
      ? await call(`/api/admin/staff/${existing.id}`, { method: "PATCH", body, success: t("saved") })
      : await call("/api/admin/staff", { body, success: t("saved") });
    if (out) onClose();
  };

  return (
    <Dialog
      open={staff !== null}
      onClose={onClose}
      title={existing ? t("editStaff") : t("addStaff")}
      footer={
        <>
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            {tc("cancel")}
          </Button>
          <Button className="flex-1" loading={busy} disabled={!valid} onClick={submit}>
            {tc("save")}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Input label={t("staffName")} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label={t("role")} value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`role_${r}`)}
              </option>
            ))}
          </Select>
          <Select label={t("branch")} value={isOwner ? "" : (branchId ?? "")} disabled={isOwner} onChange={(e) => setBranchId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{existing ? t("allBranches") : t("chooseBranch")}</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {pick(b, "name", locale)}
              </option>
            ))}
          </Select>
        </div>
        {!siteOk && <p className="text-xs text-danger-ink">{t("wrongSite")}</p>}
        <p className="flex items-center gap-2.5 rounded-card border border-line bg-field px-3 py-2 text-sm text-ink-2">
          <PortalIcon portal={MAIN_PORTAL[role]} className="size-8 rounded-[9px]" />
          {t("entersFrom", { name: tp("portal", { name: tp(`name_${MAIN_PORTAL[role]}`) }) })}
        </p>
        {!isOwner && (
          <fieldset className="rounded-card border border-line p-3">
            <legend className="px-1 text-sm font-semibold text-ink-2">{t("extraPortals")}</legend>
            <p className="mb-1 px-1 text-xs text-ink-3">{t("extraPortalsHint")}</p>
            <div className="grid sm:grid-cols-2">
              {EXTRA_PORTALS.filter((p) => p !== MAIN_PORTAL[role] && (extra.includes(p) || branchId === null || (PORTAL_SITES[p] === "kitchen") === kitchen)).map((p) => (
                <Check key={p} checked={extra.includes(p)} onChange={(v) => setExtra((l) => (v ? [...l, p] : l.filter((x) => x !== p)))} label={tp(`name_${p}`)} />
              ))}
            </div>
          </fieldset>
        )}
        {!existing && !isOwner && (
          <Input
            label={t("newPin")}
            hint={t("pinHint")}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
            inputMode="numeric"
            autoComplete="off"
            dir="ltr"
            inputClassName="tracking-[0.5em] tabular"
          />
        )}
        {isOwner && (
          <fieldset className="flex flex-col gap-4 rounded-card border border-line p-3">
            <legend className="px-1 text-sm font-semibold text-ink-2">{t("ownerLogin")}</legend>
            <Input label={t("email")} type="email" value={email} onChange={(e) => setEmail(e.target.value)} dir="ltr" autoComplete="off" />
            <Input
              label={t("password")}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              dir="ltr"
              autoComplete="new-password"
              hint={existing?.role === "owner" ? t("passwordHint") : undefined}
            />
          </fieldset>
        )}
        <Check checked={active} onChange={setActive} label={t("active")} />
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function PinDialog({ staff, onClose }: { staff: StaffRow | null; onClose: () => void }) {
  const t = useT(adminDict);
  const tc = useT(commonDict);
  const { call, busy } = useAdminApi();
  const [pin, setPin] = useState("");
  const submit = async () => {
    if (!staff || !/^\d{4}$/.test(pin)) return;
    const out = await call(`/api/admin/staff/${staff.id}/pin`, { body: { pin }, success: t("pinSaved") });
    if (out) onClose();
  };
  return (
    <Dialog
      open={!!staff}
      onClose={onClose}
      title={staff ? t("resetPinFor", { name: staff.name }) : ""}
      footer={
        <>
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            {tc("cancel")}
          </Button>
          <Button className="flex-1" loading={busy} disabled={!/^\d{4}$/.test(pin)} onClick={submit}>
            {tc("save")}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Input
          label={t("newPin")}
          hint={t("pinHint")}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          dir="ltr"
          name="pin"
          inputClassName="h-14 text-center text-2xl tracking-[0.6em] tabular"
        />
      </form>
    </Dialog>
  );
}
