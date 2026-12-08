"use client";

import { usePortal } from "@/components/portal/portal-context";
import { ChevronDown, ClipboardList, EyeOff, Send, X } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Select, useAdminApi } from "@/components/admin/ui";
import { Button, Dialog, Textarea } from "@/components/ui";
import { invDict } from "@/i18n/dictionaries/inventory";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { fmtQty, money3, timeAgo, type Unit } from "./format";
import { useLiveRefresh } from "./shared";

type Named = { nameAr: string; nameEn: string };
export type ReportCount = {
  id: number;
  branchId: number;
  status: "submitted" | "approved" | "rejected";
  blind: boolean;
  submittedAt: string;
  reviewedAt: string | null;
  note: string | null;
  varianceFils: number;
  location: Named;
  branch: Named;
  staff: { name: string } | null;
  reviewer: { name: string } | null;
  lines: { id: number; expectedQty: number; countedQty: number; unitCostMf: number; item: Named & { baseUnit: Unit } }[];
};
export type ReportSummary = { branchId: number; nameAr: string; nameEn: string; counts: number; pending: number; approved: number; rejected: number; varianceFils: number; lines: number; matched: number; lastAt: string | null };
export type ReportRequest = {
  id: number;
  branch: { id: number } & Named;
  location: ({ id: number } & Named) | null;
  note: string | null;
  createdAt: string;
  cancelled: boolean;
  locations: ({ id: number; countId: number | null } & Named)[];
  done: boolean;
  doneAt: string | null;
};
export type ReportSite = { id: number; locations: ({ id: number } & Named)[] } & Named;

const diffOf = (l: { expectedQty: number; countedQty: number }) => Math.round((l.countedQty - l.expectedQty) * 10000) / 10000;

/**
 * Owner's counts page (read-only): per-branch results for the last 30 days, every count with its
 * lines, and count requests sent to branch managers. Approving stays with the branch manager.
 */
export function CountsReport({ sites, summary, counts, requests, branchId }: { sites: ReportSite[]; summary: ReportSummary[]; counts: ReportCount[]; requests: ReportRequest[]; branchId: number | null }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [asking, setAsking] = useState(false);
  useLiveRefresh(usePortal().stream, (e) => e.type === "stock.count");

  const setBranch = (id: number | null) => {
    const next = new URLSearchParams(params.toString());
    if (id === null) next.delete("branch");
    else next.set("branch", String(id));
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const shownRequests = requests.filter((r) => branchId === null || r.branch.id === branchId);
  const openRequests = shownRequests.filter((r) => !r.done && !r.cancelled);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[26px] leading-tight font-bold md:text-[28px]">{t("reportTitle")}</h1>
          <p className="mt-0.5 text-[13px] text-ink-3">{t("reportHint")}</p>
        </div>
        <motion.button whileTap={{ scale: 0.96 }} type="button" onClick={() => setAsking(true)} className="flex h-11 items-center gap-2 rounded-full bg-action px-5 text-[14px] font-bold text-white hover:bg-action-hover" data-action="request-count">
          <Send className="size-4 rtl:-scale-x-100" aria-hidden />
          {t("requestCount")}
        </motion.button>
      </div>

      {/* per-branch results */}
      <section>
        <p className="mb-2 text-[12px] font-semibold text-ink-3">{t("last30")}</p>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {sites
            .map((s) => summary.find((x) => x.branchId === s.id) ?? { branchId: s.id, nameAr: s.nameAr, nameEn: s.nameEn, counts: 0, pending: 0, approved: 0, rejected: 0, varianceFils: 0, lines: 0, matched: 0, lastAt: null })
            .map((b, i) => {
              const acc = b.lines ? Math.round((b.matched / b.lines) * 100) : null;
              const active = branchId === b.branchId;
              return (
                <motion.button
                  key={b.branchId}
                  type="button"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ ...spring.sheet, delay: Math.min(i, 8) * 0.04 }}
                  onClick={() => setBranch(active ? null : b.branchId)}
                  aria-pressed={active}
                  className={cn("flex flex-col gap-3 rounded-tile border bg-surface p-4 text-start transition-colors", active ? "border-season" : "border-line hover:border-line-strong")}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[16px] font-bold">{pick(b, "name", locale)}</span>
                    {b.pending > 0 && <span className="shrink-0 rounded-full bg-season-soft px-2.5 py-1 text-[11px] font-semibold text-season-ink">{t("awaitingManager")} · {b.pending}</span>}
                  </div>
                  {b.counts === 0 ? (
                    <p className="text-[13px] text-ink-4">{t("noCountsYet")}</p>
                  ) : (
                    <div className="grid grid-cols-3 gap-2">
                      <Stat label={t("countsLabel")} value={String(b.counts)} />
                      <Stat label={t("accuracy")} value={acc === null ? "—" : `${acc}%`} tone={acc === null ? undefined : acc >= 90 ? "good" : acc >= 70 ? "warn" : "bad"} />
                      <Stat label={t("varianceValue")} value={(b.varianceFils > 0 ? "+" : "") + money3(b.varianceFils, locale)} tone={b.varianceFils < 0 ? "bad" : b.varianceFils > 0 ? "good" : undefined} />
                    </div>
                  )}
                  {b.lastAt && <p className="text-[11px] text-ink-4">{t("lastCount", { when: timeAgo(b.lastAt, t, locale) })}</p>}
                </motion.button>
              );
            })}
        </div>
      </section>

      {/* requests */}
      {shownRequests.length > 0 && (
        <section>
          <h2 className="mb-2 text-[16px] font-bold">
            {t("requests")} {openRequests.length > 0 && <span className="text-season-ink">({openRequests.length})</span>}
          </h2>
          <div className="overflow-hidden rounded-tile border border-line bg-sheet">
            {shownRequests.map((r) => (
              <RequestRow key={r.id} r={r} />
            ))}
          </div>
        </section>
      )}

      {/* every count */}
      <section>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="flex-1 text-[16px] font-bold">{t("allCounts")}</h2>
          <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
            {[{ id: null as number | null, nameAr: t("allBranchesF"), nameEn: t("allBranchesF") }, ...sites].map((s) => (
              <button key={s.id ?? "all"} type="button" onClick={() => setBranch(s.id)} aria-pressed={branchId === s.id} className={cn("h-9 shrink-0 rounded-full border px-3 text-[12px] font-semibold whitespace-nowrap", branchId === s.id ? "border-season bg-season text-white" : "border-line-3 text-ink-2")}>
                {pick(s, "name", locale)}
              </button>
            ))}
          </div>
        </div>
        {counts.length === 0 ? (
          <p className="rounded-tile border border-line bg-sheet px-4 py-10 text-center text-ink-3">{t("noCountsYet")}</p>
        ) : (
          <div className="overflow-hidden rounded-tile border border-line bg-sheet">
            {counts.map((c) => (
              <CountRow key={c.id} c={c} />
            ))}
          </div>
        )}
      </section>

      {asking && <RequestDialog sites={sites} preset={branchId} onClose={() => setAsking(false)} />}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "good" | "warn" | "bad" }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-[11px] text-ink-4">{label}</p>
      <p className={cn("tabular truncate text-[17px] font-bold", tone === "good" && "text-success-ink", tone === "warn" && "text-warning", tone === "bad" && "text-danger-ink")}>
        <bdi>{value}</bdi>
      </p>
    </div>
  );
}

function RequestRow({ r }: { r: ReportRequest }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useAdminApi();
  const doneN = r.locations.filter((l) => l.countId !== null).length;
  const open = !r.done && !r.cancelled;
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3 last:border-0">
      <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-[10px]", open ? "bg-season text-white" : "bg-control text-ink-3")} aria-hidden>
        <ClipboardList className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold">
          {pick(r.branch, "name", locale)} · {r.location ? pick(r.location, "name", locale) : t("wholeSite")}
        </span>
        <span className="block truncate text-[12px] text-ink-4">
          {timeAgo(r.createdAt, t, locale)}
          {r.locations.length > 1 && ` · ${t("reqProgress", { done: doneN, total: r.locations.length })}`}
          {r.note ? ` · ${r.note}` : ""}
        </span>
      </span>
      <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold", r.done ? "bg-action-soft text-success-ink" : r.cancelled ? "bg-control text-ink-3" : "bg-season-soft text-season-ink")}>
        {r.done ? t("reqDone") : r.cancelled ? t("reqCancelled") : t("reqOpen")}
      </span>
      {open && (
        <button type="button" disabled={busy} onClick={() => call(`/api/admin/count-requests/${r.id}`, { method: "DELETE" })} aria-label={t("cancelRequest")} title={t("cancelRequest")} className="flex size-9 shrink-0 items-center justify-center rounded-full text-ink-3 hover:bg-control hover:text-ink disabled:opacity-50">
          <X className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

function CountRow({ c }: { c: ReportCount }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const [open, setOpen] = useState(false);
  const diffs = c.lines.filter((l) => diffOf(l) !== 0).length;
  const status =
    c.status === "submitted"
      ? { label: t("awaitingManager"), cls: "bg-season-soft text-season-ink" }
      : c.status === "approved"
        ? { label: t("approvedBy", { name: c.reviewer?.name ?? "—" }), cls: "bg-action-soft text-success-ink" }
        : { label: t("rejectedBy", { name: c.reviewer?.name ?? "—" }), cls: "bg-danger-soft text-danger-ink" };
  return (
    <div className="border-b border-line last:border-0" data-count-id={c.id}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-start hover:bg-control/40">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold">
            {pick(c.branch, "name", locale)} · {pick(c.location, "name", locale)}
          </span>
          <span className="flex items-center gap-1.5 truncate text-[12px] text-ink-4">
            {c.blind && <EyeOff className="size-3 shrink-0" aria-label={t("blindCount")} />}
            {t("countBy", { name: c.staff?.name ?? "—", at: timeAgo(c.submittedAt, t, locale) })} · {t("diffItems")}: {diffs}
            {c.note ? ` · ${c.note}` : ""}
          </span>
        </span>
        <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold", status.cls)}>{status.label}</span>
        <bdi className={cn("tabular w-24 shrink-0 text-end text-[14px] font-bold", c.varianceFils < 0 ? "text-danger-ink" : c.varianceFils > 0 ? "text-success-ink" : "text-ink-3")}>{(c.varianceFils > 0 ? "+" : "") + money3(c.varianceFils, locale)}</bdi>
        <ChevronDown className={cn("size-4 shrink-0 text-ink-4 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring.sheet} className="overflow-hidden">
            <div className="overflow-x-auto border-t border-line bg-field/40">
              <div className="min-w-[560px]">
                <div className="grid grid-cols-[2fr_1fr_1fr_1.2fr_1fr] gap-3 px-4 py-2 text-[12px] text-ink-4">
                  <span>{t("item")}</span>
                  <span>{t("expected")}</span>
                  <span>{t("counted")}</span>
                  <span>{t("variance")}</span>
                  <span>{t("varianceValue")}</span>
                </div>
                {c.lines.map((l) => {
                  const diff = diffOf(l);
                  const value = (diff * l.unitCostMf) / 1000;
                  return (
                    <div key={l.id} className={cn("grid grid-cols-[2fr_1fr_1fr_1.2fr_1fr] items-center gap-3 border-t border-line px-4 py-2 text-[13px]", diff !== 0 && "bg-season-surface")}>
                      <span className="truncate font-semibold">{pick(l.item, "name", locale)}</span>
                      <bdi className="text-ink-2">{fmtQty(l.expectedQty, l.item.baseUnit, t)}</bdi>
                      <bdi className="font-bold">{fmtQty(l.countedQty, l.item.baseUnit, t)}</bdi>
                      <span>
                        <span className={cn("inline-block rounded-full px-2 py-0.5 text-[12px] font-bold", diff === 0 ? "bg-action-soft text-success-ink" : "bg-season-soft text-season-ink")}>
                          <bdi>{diff === 0 ? t("matches") : `${diff > 0 ? "+" : ""}${fmtQty(diff, l.item.baseUnit, t)}`}</bdi>
                        </span>
                      </span>
                      <bdi className={cn(value < 0 ? "text-danger-ink" : value > 0 ? "text-success-ink" : "text-ink-3")}>{diff === 0 ? "—" : money3(value, locale)}</bdi>
                    </div>
                  );
                })}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function RequestDialog({ sites, preset, onClose }: { sites: ReportSite[]; preset: number | null; onClose: () => void }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useAdminApi();
  const [branchId, setBranchId] = useState<number>(preset ?? sites[0]?.id ?? 0);
  const [locationId, setLocationId] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const site = sites.find((s) => s.id === branchId);
  const send = async () => {
    if (await call("/api/admin/count-requests", { body: { branchId, locationId, note: note.trim() || null }, success: t("requestSent") })) onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("requestTitle")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} className="flex-1">
            {t("cancel")}
          </Button>
          <Button onClick={send} loading={busy} disabled={!branchId} className="flex-1" data-action="send-request">
            {t("sendRequest")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Select
          label={t("site")}
          value={branchId}
          onChange={(e) => {
            setBranchId(Number(e.target.value));
            setLocationId(null);
          }}
        >
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {pick(s, "name", locale)}
            </option>
          ))}
        </Select>
        <Select label={t("location")} value={locationId ?? ""} onChange={(e) => setLocationId(e.target.value ? Number(e.target.value) : null)}>
          <option value="">{t("wholeSite")}</option>
          {site?.locations.map((l) => (
            <option key={l.id} value={l.id}>
              {pick(l, "name", locale)}
            </option>
          ))}
        </Select>
        <Textarea label={t("requestNote")} value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
      </div>
    </Dialog>
  );
}
