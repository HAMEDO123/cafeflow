"use client";

import { AlertTriangle, CarFront, ExternalLink, MonitorPlay, Pencil, Plus, Power, Printer, RefreshCw, ShoppingBag, Trash2 } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Dialog, Input } from "@/components/ui";
import { adminDict } from "@/i18n/dictionaries/admin";
import { commonDict } from "@/i18n/dictionaries/common";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { fadeUp, spring, stagger } from "@/lib/motion";
import type { BranchTables } from "@/server/admin-tables";
import { IconButton, PageHeader, useAdminApi, useConfirm } from "./ui";

export type AdminTableRow = { id: number; label: string; token: string; active: boolean; url: string; qr: string };

/** "16" -> ["16"], "16-20" -> ["16",...,"20"], "تراس 1" -> ["تراس 1"]. */
export function expandLabels(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[,،\n]/).map((p) => p.trim()).filter(Boolean)) {
    const m = part.match(/^(\d{1,4})\s*[-–]\s*(\d{1,4})$/);
    if (m) {
      const [a, b] = [Number(m[1]), Number(m[2])].sort((x, y) => x - y);
      for (let n = a; n <= Math.min(b, a + 99); n++) out.push(String(n));
    } else out.push(part.slice(0, 30));
  }
  return [...new Set(out)].slice(0, 100);
}

export function TablesManager({
  branch,
  overview,
  tables,
  drive = null,
  pickup = null,
}: {
  branch: BranchTables | null;
  overview: BranchTables[];
  tables: AdminTableRow[];
  drive?: { token: string; qr: string; /** Who is at the drive-thru window now. */ till: string | null } | null;
  /** Order ahead: its link and QR (once switched on). */
  pickup?: { token: string; qr: string } | null;
}) {
  const { locale } = useLocale();
  const t = useT(adminDict);
  const tc = useT(commonDict);
  const { call, busy } = useAdminApi();
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [adding, setAdding] = useState(false);
  const [labels, setLabels] = useState("");
  const [renaming, setRenaming] = useState<AdminTableRow | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const [count, setCount] = useState("");
  const name = branch ? pick(branch, "name", locale) : "";
  const n = /^\d{1,3}$/.test(count) ? Math.min(100, Number(count)) : 0;
  const add = (list: string[]) => (branch ? call<unknown[]>("/api/admin/tables", { body: { branchId: branch.id, labels: list }, success: t("tablesAdded", { count: list.length }) }) : Promise.resolve(null));

  const preview = expandLabels(labels);

  return (
    <>
      <PageHeader
        title={t("tablesTitle")}
        subtitle={t("tablesSubtitle")}
        actions={
          branch && tables.length > 0 ? (
          <>
            <a
              href={`/admin/print/tables?branch=${branch.id}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-12 items-center gap-2 rounded-control border border-line px-4 text-[15px] font-semibold hover:bg-control"
            >
              <Printer className="size-4" aria-hidden />
              {t("printAllOf", { branch: name })}
            </a>
            <Button start={<Plus className="size-4" aria-hidden />} onClick={() => setAdding(true)}>
              {t("addTables")}
            </Button>
          </>
          ) : undefined
        }
      />

      <ul className="mb-6 grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-4" aria-label={t("branch")}>
        {overview.map((b) => (
          <li key={b.id}>
            <Link
              href={`/admin/tables?branch=${b.id}`}
              scroll={false}
              aria-current={b.id === branch?.id ? "page" : undefined}
              data-branch-card={b.id}
              className={cn("flex h-full flex-col gap-1.5 rounded-tile border bg-surface p-3.5 transition-colors", b.id === branch?.id ? "border-season bg-season-soft" : "border-line hover:border-line-strong")}
            >
              <span className="text-[15px] leading-tight font-bold">{pick(b, "name", locale)}</span>
              <span className="mt-auto flex flex-wrap gap-1">
                {b.tables === 0 ? <Badge tone="danger">{t("branchNoQr")}</Badge> : <Badge tone="success">{t("branchQr", { n: b.active })}</Badge>}
                {b.waiters === 0 && <Badge tone="warning">{t("branchNoWaiter")}</Badge>}
                {b.cashiers === 0 && <Badge tone="warning">{t("branchNoCashier")}</Badge>}
                {b.driveActive && <Badge tone="info">{t("driveBadge")}</Badge>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mb-5 flex items-start gap-2.5 rounded-tile border border-line bg-surface px-4 py-3 text-sm text-ink-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-season-ink" aria-hidden />
        {t("qrRule")}
      </p>

      {branch && (
        <section className="mb-6 rounded-tile border border-line bg-surface p-4" data-drive-card={branch.id}>
          <div className="flex flex-wrap items-center gap-4">
            {drive && branch.driveActive ? (
              <div className="size-[104px] shrink-0 rounded-[12px] bg-white p-1.5 [&_svg]:size-full" role="img" aria-label={`QR · ${t("driveTitle")}`} dangerouslySetInnerHTML={{ __html: drive.qr }} />
            ) : (
              <span className="grid size-[104px] shrink-0 place-items-center rounded-[12px] bg-info-soft text-info-ink">
                <CarFront className="size-12" strokeWidth={1.6} aria-hidden />
              </span>
            )}
            <div className="min-w-0 flex-1 basis-64">
              <h2 className="flex flex-wrap items-center gap-2 text-xl font-bold">
                {t("driveTitle")} · {name}
                <Badge tone={branch.driveActive ? "success" : "neutral"}>{branch.driveActive ? t("driveOn") : t("driveOff")}</Badge>
                {branch.driveActive && <Badge tone={branch.driveOpen ? "info" : "warning"}>{branch.driveOpen ? t("driveOpenNow") : t("driveClosedNow")}</Badge>}
              </h2>
              <p className="mt-1 text-sm text-ink-3">{t("driveHint")}</p>
              {drive && branch.driveActive && (
                <p className={cn("mt-1.5 flex items-center gap-1.5 text-sm font-semibold", drive.till ? "text-success-ink" : "text-warning-ink")} data-drive-till>
                  <CarFront className="size-4" aria-hidden />
                  {drive.till ? t("driveTillNow", { name: drive.till }) : t("driveNoTill")}
                </p>
              )}
              {drive && branch.driveActive && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {[
                    { href: `/admin/print/drive?branch=${branch.id}`, label: t("drivePrint"), icon: Printer },
                    { href: `/d/${drive.token}`, label: t("driveOpenPage"), icon: ExternalLink },
                    { href: `/d/${drive.token}/board`, label: t("driveBoardPage"), icon: MonitorPlay },
                  ].map(({ href, label, icon: Icon }) => (
                    <a key={href} href={href} target="_blank" rel="noreferrer" className="inline-flex h-11 items-center gap-2 rounded-control border border-line px-3.5 text-sm font-semibold hover:bg-control">
                      <Icon className="size-4" aria-hidden />
                      {label}
                    </a>
                  ))}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {branch.driveActive ? (
                <>
                  <Button variant="secondary" loading={busy} data-action="drive-open" onClick={() => void call(`/api/admin/drive/${branch.id}`, { method: "PATCH", body: { open: !branch.driveOpen }, success: t("saved") })}>
                    {branch.driveOpen ? t("driveCloseNow") : t("driveOpenIt")}
                  </Button>
                  <IconButton
                    label={t("regenerate")}
                    onClick={async () => {
                      if (await confirm({ title: t("regenerate"), body: t("driveRegenConfirm", { branch: name }), danger: true })) void call(`/api/admin/drive/${branch.id}`, { method: "PATCH", body: { regenerateToken: true }, success: t("saved") });
                    }}
                  >
                    <RefreshCw className="size-4" aria-hidden />
                  </IconButton>
                  <IconButton
                    label={t("driveDisable")}
                    tone="active"
                    onClick={async () => {
                      if (await confirm({ title: t("driveDisable"), body: t("driveDisableConfirm", { branch: name }), danger: true })) void call(`/api/admin/drive/${branch.id}`, { method: "PATCH", body: { active: false }, success: t("saved") });
                    }}
                  >
                    <Power className="size-4" aria-hidden />
                  </IconButton>
                </>
              ) : (
                <Button loading={busy} data-action="drive-enable" start={<CarFront className="size-4" aria-hidden />} onClick={() => void call(`/api/admin/drive/${branch.id}`, { method: "PATCH", body: { active: true }, success: t("saved") })}>
                  {t("driveEnable")}
                </Button>
              )}
            </div>
          </div>
        </section>
      )}

      {branch && (
        <section className="mb-6 rounded-tile border border-line bg-surface p-4" data-pickup-card={branch.id}>
          <div className="flex flex-wrap items-center gap-4">
            {pickup && branch.pickupActive ? (
              <div className="size-[104px] shrink-0 rounded-[12px] bg-white p-1.5 [&_svg]:size-full" role="img" aria-label={`QR · ${t("pickupTitle")}`} dangerouslySetInnerHTML={{ __html: pickup.qr }} />
            ) : (
              <span className="grid size-[104px] shrink-0 place-items-center rounded-[12px] bg-info-soft text-info-ink">
                <ShoppingBag className="size-12" strokeWidth={1.6} aria-hidden />
              </span>
            )}
            <div className="min-w-0 flex-1 basis-64">
              <h2 className="flex flex-wrap items-center gap-2 text-xl font-bold">
                {t("pickupTitle")} · {name}
                <Badge tone={branch.pickupActive ? "success" : "neutral"}>{branch.pickupActive ? t("driveOn") : t("driveOff")}</Badge>
              </h2>
              <p className="mt-1 text-sm text-ink-3">{t("pickupHint")}</p>
              {pickup && branch.pickupActive && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <a href={`/p/${pickup.token}`} target="_blank" rel="noreferrer" className="inline-flex h-11 items-center gap-2 rounded-control border border-line px-3.5 text-sm font-semibold hover:bg-control" data-pickup-link>
                    <ExternalLink className="size-4" aria-hidden />
                    {t("pickupOpenPage")}
                  </a>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {branch.pickupActive ? (
                <>
                  <IconButton
                    label={t("regenerate")}
                    onClick={async () => {
                      if (await confirm({ title: t("regenerate"), body: t("pickupRegenConfirm", { branch: name }), danger: true })) void call(`/api/admin/pickup/${branch.id}`, { method: "PATCH", body: { regenerateToken: true }, success: t("saved") });
                    }}
                  >
                    <RefreshCw className="size-4" aria-hidden />
                  </IconButton>
                  <IconButton
                    label={t("pickupDisable")}
                    tone="active"
                    onClick={async () => {
                      if (await confirm({ title: t("pickupDisable"), body: t("pickupDisableConfirm", { branch: name }), danger: true })) void call(`/api/admin/pickup/${branch.id}`, { method: "PATCH", body: { active: false }, success: t("saved") });
                    }}
                  >
                    <Power className="size-4" aria-hidden />
                  </IconButton>
                </>
              ) : (
                <Button loading={busy} data-action="pickup-enable" start={<ShoppingBag className="size-4" aria-hidden />} onClick={() => void call(`/api/admin/pickup/${branch.id}`, { method: "PATCH", body: { active: true }, success: t("saved") })}>
                  {t("pickupEnable")}
                </Button>
              )}
            </div>
          </div>
        </section>
      )}

      {!branch ? (
        <p className="rounded-tile border border-dashed border-line py-14 text-center text-ink-3">{t("pickBranchQr")}</p>
      ) : tables.length === 0 ? (
        <div className="rounded-tile border border-dashed border-line-strong px-5 py-10 text-center">
          <p className="text-lg font-bold">{t("makeQrTitle", { branch: name })}</p>
          <p className="mx-auto mt-1 mb-5 max-w-md text-sm text-ink-3">{t("makeQrHint")}</p>
          <form
            className="mx-auto flex max-w-sm items-end justify-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (n > 0) void add(Array.from({ length: n }, (_, i) => String(i + 1)));
            }}
          >
            <Input label={t("howManyTables")} value={count} inputMode="numeric" maxLength={3} onChange={(e) => setCount(e.target.value.replace(/\D/g, ""))} data-field="count" className="w-36 text-start" />
            <Button type="submit" loading={busy} disabled={n === 0} data-action="make-qr">
              {n > 0 ? t("makeQrN", { n }) : t("makeQr")}
            </Button>
          </form>
        </div>
      ) : (
        <>
        <h2 className="mb-3 text-xl font-bold">
          {t("tablesOf", { branch: name })} <span className="tabular text-ink-3">({tables.length})</span>
        </h2>
        <motion.ul variants={stagger(0.04)} initial="hidden" animate="show" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          <AnimatePresence initial={false}>
            {tables.map((tb) => (
              <motion.li key={tb.id} layout variants={fadeUp} exit={{ opacity: 0, scale: 0.95 }} className={cn("flex flex-col rounded-tile border border-line bg-surface", !tb.active && "opacity-60")}>
                <div className="flex items-start gap-3 p-4">
                  <div
                    className="size-[84px] shrink-0 rounded-[10px] bg-white p-1.5 [&_svg]:size-full"
                    role="img"
                    aria-label={`QR · ${t("tableN", { label: tb.label })}`}
                    dangerouslySetInnerHTML={{ __html: tb.qr }}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-ink-3">{t("tableN", { label: "" }).trim()}</p>
                    <p className="text-[32px] leading-none font-bold tabular">{tb.label}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <Badge tone={tb.active ? "success" : "neutral"}>{tb.active ? t("active") : t("inactive")}</Badge>
                    </div>
                    <p className="mt-2 truncate font-mono text-[11px] text-ink-3" dir="ltr">
                      /t/{tb.token}
                    </p>
                  </div>
                </div>
                {/* Two rows so the actions fit a narrow card (4 columns on wide screens). */}
                <div className="mt-auto flex items-center gap-0.5 border-t border-line px-2 py-1">
                  <a
                    href={`/admin/print/tables?ids=${tb.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="me-auto inline-flex h-11 min-w-0 items-center gap-2 rounded-control px-3 text-sm font-semibold whitespace-nowrap text-ink hover:bg-control"
                  >
                    <Printer className="size-4" aria-hidden />
                    {t("printQr")}
                  </a>
                  <a
                    href={tb.url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={t("openTableMenu")}
                    title={t("openTableMenu")}
                    className="flex size-11 items-center justify-center rounded-control text-ink-2 hover:bg-control hover:text-ink"
                  >
                    <ExternalLink className="size-4" aria-hidden />
                  </a>
                </div>
                <div className="grid grid-cols-4 justify-items-center border-t border-line px-2 py-1">
                  <IconButton
                    label={t("renameTable")}
                    onClick={() => {
                      setRenaming(tb);
                      setNewLabel(tb.label);
                    }}
                  >
                    <Pencil className="size-4" aria-hidden />
                  </IconButton>
                  <IconButton
                    label={t("regenerate")}
                    onClick={async () => {
                      if (await confirm({ title: t("regenerate"), body: t("confirmRegenerate", { label: tb.label }), danger: true }))
                        void call(`/api/admin/tables/${tb.id}`, { method: "PATCH", body: { regenerateToken: true }, success: t("saved") });
                    }}
                  >
                    <RefreshCw className="size-4" aria-hidden />
                  </IconButton>
                  <IconButton
                    label={tb.active ? t("deactivate") : t("activate")}
                    tone={tb.active ? "default" : "active"}
                    onClick={() => void call(`/api/admin/tables/${tb.id}`, { method: "PATCH", body: { active: !tb.active } })}
                  >
                    <Power className="size-4" aria-hidden />
                  </IconButton>
                  <IconButton
                    label={t("deleteTable")}
                    tone="danger"
                    onClick={async () => {
                      if (await confirm({ title: t("confirmDeleteTable", { label: tb.label }), danger: true }))
                        void call(`/api/admin/tables/${tb.id}`, { method: "DELETE", success: t("deleted") });
                    }}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </IconButton>
                </div>
              </motion.li>
            ))}
          </AnimatePresence>
        </motion.ul>
        </>
      )}

      <Dialog
        open={adding}
        onClose={() => setAdding(false)}
        title={`${t("addTables")} · ${name}`}
        footer={
          <>
            <Button variant="secondary" className="flex-1" onClick={() => setAdding(false)}>
              {tc("cancel")}
            </Button>
            <Button
              className="flex-1"
              loading={busy}
              disabled={!preview.length}
              onClick={async () => {
                const out = await add(preview);
                if (out) {
                  setAdding(false);
                  setLabels("");
                }
              }}
            >
              {tc("add")}
            </Button>
          </>
        }
      >
        <Input label={t("tableLabels")} hint={t("tableLabelsHint")} value={labels} onChange={(e) => setLabels(e.target.value)} autoFocus />
        {preview.length > 0 && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={spring.press} className="mt-3 flex flex-wrap gap-1.5">
            {preview.slice(0, 40).map((l) => (
              <Badge key={l} tone="neutral" size="md">
                {l}
              </Badge>
            ))}
            {preview.length > 40 && <Badge tone="neutral">+{preview.length - 40}</Badge>}
          </motion.div>
        )}
      </Dialog>

      <Dialog
        open={!!renaming}
        onClose={() => setRenaming(null)}
        title={t("renameTable")}
        footer={
          <>
            <Button variant="secondary" className="flex-1" onClick={() => setRenaming(null)}>
              {tc("cancel")}
            </Button>
            <Button
              className="flex-1"
              loading={busy}
              disabled={!newLabel.trim()}
              onClick={async () => {
                if (!renaming) return;
                const out = await call(`/api/admin/tables/${renaming.id}`, { method: "PATCH", body: { label: newLabel.trim() }, success: t("saved") });
                if (out) setRenaming(null);
              }}
            >
              {tc("save")}
            </Button>
          </>
        }
      >
        <Input label={t("tableLabels")} value={newLabel} onChange={(e) => setNewLabel(e.target.value)} maxLength={30} />
      </Dialog>
      {confirmDialog}
    </>
  );
}
