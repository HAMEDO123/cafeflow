"use client";

import { usePortal } from "@/components/portal/portal-context";
import { ClipboardCheck, ClipboardList, EyeOff } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAdminApi } from "@/components/admin/ui";
import { Button, Dialog, Textarea } from "@/components/ui";
import { invDict } from "@/i18n/dictionaries/inventory";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { fmtQty, money3, timeAgo, type Unit } from "./format";
import { DoneCheck, useLiveRefresh } from "./shared";

type Count = {
  id: number;
  status: "submitted" | "approved" | "rejected";
  blind: boolean;
  submittedAt: string;
  reviewedAt: string | null;
  note: string | null;
  varianceFils: number;
  location: { nameAr: string; nameEn: string };
  branch: { nameAr: string; nameEn: string };
  staff: { name: string } | null;
  reviewer: { name: string } | null;
  lines: { id: number; itemId: number; expectedQty: number; countedQty: number; unitCostMf: number; item: { nameAr: string; nameEn: string; baseUnit: Unit } }[];
};

type OpenRequest = { id: number; location: { nameAr: string; nameEn: string } | null; note: string | null; createdAt: string; locations: { id: number; nameAr: string; nameEn: string; countId: number | null }[] };

export function CountsScreen({ data }: { data: { pending: Count[]; history: Count[]; requests?: OpenRequest[] } }) {
  const t = useT(invDict);
  useLiveRefresh(usePortal().stream, (e) => e.type === "stock.count" || e.type === "stock.request");
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-[26px] leading-tight font-bold md:text-[28px]">{t("countsTitle")}</h1>
        <p className="mt-0.5 text-[12px] text-ink-3">{t("countsHint")}</p>
      </div>
      {(data.requests ?? []).length > 0 && <OwnerRequests requests={data.requests!} />}
      <h2 className="text-[16px] font-bold">
        {t("pending")} ({data.pending.length})
      </h2>
      {data.pending.length === 0 && <p className="rounded-tile border border-line bg-sheet px-4 py-10 text-center text-ink-3">{t("noPendingCounts")}</p>}
      <AnimatePresence initial={false}>
        {data.pending.map((c, i) => (
          <PendingCount key={c.id} c={c} index={i} />
        ))}
      </AnimatePresence>
      {data.history.length > 0 && (
        <>
          <h2 className="mt-2 text-[16px] font-bold">{t("history")}</h2>
          <div className="overflow-hidden rounded-tile border border-line bg-sheet">
            {data.history.map((c) => (
              <HistoryRow key={c.id} c={c} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** The owner's open count requests for this branch: which locations still need a count. */
function OwnerRequests({ requests }: { requests: OpenRequest[] }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  return (
    <section className="overflow-hidden rounded-[18px] border border-season/50 bg-season-surface">
      <p className="flex items-center gap-2 border-b border-season/30 px-4 py-3 text-[15px] font-bold text-season-ink">
        <ClipboardList className="size-4" aria-hidden />
        {t("requestedByOwner")} ({requests.length})
      </p>
      {requests.map((r) => {
        const left = r.locations.filter((l) => l.countId === null);
        return (
          <div key={r.id} className="flex flex-wrap items-center gap-2 border-b border-season/20 px-4 py-2.5 text-[13px] last:border-0">
            <span className="font-semibold">{r.location ? pick(r.location, "name", locale) : t("wholeSite")}</span>
            <span className="text-ink-3">· {timeAgo(r.createdAt, t, locale)}</span>
            {r.note && <span className="text-ink-2">· {r.note}</span>}
            <span className="ms-auto flex flex-wrap gap-1.5">
              {left.map((l) => (
                <span key={l.id} className="rounded-full border border-season/40 bg-sheet px-2.5 py-0.5 text-[12px]">
                  {pick(l, "name", locale)}
                </span>
              ))}
            </span>
          </div>
        );
      })}
    </section>
  );
}

function PendingCount({ c, index }: { c: Count; index: number }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useAdminApi();
  const router = useRouter();
  const [done, setDone] = useState<"approved" | "rejected" | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const diffs = c.lines.filter((l) => Math.abs(l.countedQty - l.expectedQty) > 0.0001);
  const approve = async () => {
    if (await call(`/api/inventory/counts/${c.id}/approve`, { body: {}, refresh: false })) {
      setDone("approved");
      setTimeout(() => router.refresh(), 1400);
    }
  };
  const reject = async () => {
    if (await call(`/api/inventory/counts/${c.id}/reject`, { body: { note: note || null }, refresh: false })) {
      setRejecting(false);
      setDone("rejected");
      setTimeout(() => router.refresh(), 1400);
    }
  };
  return (
    <motion.section layout initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97 }} transition={{ ...spring.sheet, delay: index * 0.06 }} className="overflow-hidden rounded-[18px] border border-line bg-sheet" data-count-id={c.id}>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3.5">
        <span className="flex size-10 items-center justify-center rounded-[12px] bg-season text-white" aria-hidden>
          <ClipboardCheck className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold">
            {pick(c.branch, "name", locale)} · {pick(c.location, "name", locale)}
          </p>
          <p className="flex items-center gap-1.5 text-[12px] text-ink-3">
            {c.blind && (
              <span className="inline-flex items-center gap-1 rounded-full bg-season-soft px-2 py-0.5 text-[11px] text-season-ink">
                <EyeOff className="size-3" aria-hidden />
                {t("blindCount")}
              </span>
            )}
            {t("countBy", { name: c.staff?.name ?? "—", at: timeAgo(c.submittedAt, t, locale) })}
          </p>
        </div>
        <div className="text-end">
          <p className="text-[11px] text-ink-4">{t("varianceValue")}</p>
          <p className={cn("text-[18px] font-bold", c.varianceFils < 0 ? "text-danger-ink" : c.varianceFils > 0 ? "text-success-ink" : "text-ink")}>
            <bdi>{(c.varianceFils > 0 ? "+" : "") + money3(c.varianceFils, locale)}</bdi>
          </p>
        </div>
      </div>
      <AnimatePresence mode="wait" initial={false}>
        {done ? (
          <motion.div key="done" initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }}>
            <DoneCheck size={72} label={done === "approved" ? t("approved") : t("rejected")} />
          </motion.div>
        ) : (
          <motion.div key="lines">
            <div className="grid grid-cols-[2fr_1fr_1fr_1.2fr_1fr] gap-3 border-b border-line px-4 py-2.5 text-[12px] text-ink-4">
              <span>{t("item")}</span>
              <span>{t("expected")}</span>
              <span>{t("counted")}</span>
              <span>{t("variance")}</span>
              <span>{t("varianceValue")}</span>
            </div>
            {c.lines.map((l, k) => {
              const diff = Math.round((l.countedQty - l.expectedQty) * 10000) / 10000;
              const value = (diff * l.unitCostMf) / 1000;
              return (
                <motion.div key={l.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: k * 0.04 }} className={cn("grid grid-cols-[2fr_1fr_1fr_1.2fr_1fr] items-center gap-3 border-b border-line px-4 py-2.5 text-[13px]", diff !== 0 && "bg-season-surface")}>
                  <span className="truncate font-semibold">{pick(l.item, "name", locale)}</span>
                  <bdi className="text-ink-2">{fmtQty(l.expectedQty, l.item.baseUnit, t)}</bdi>
                  <bdi className="font-bold">{fmtQty(l.countedQty, l.item.baseUnit, t)}</bdi>
                  <span>
                    <span className={cn("inline-block rounded-full px-2 py-0.5 text-[12px] font-bold", diff === 0 ? "bg-action-soft text-success-ink" : "bg-season-soft text-season-ink")}>
                      <bdi>{diff === 0 ? t("matches") : `${diff > 0 ? "+" : ""}${fmtQty(diff, l.item.baseUnit, t)}`}</bdi>
                    </span>
                  </span>
                  <bdi className={cn(value < 0 ? "text-danger-ink" : value > 0 ? "text-success-ink" : "text-ink-3")}>{diff === 0 ? "—" : money3(value, locale)}</bdi>
                </motion.div>
              );
            })}
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <span className="text-[13px] text-ink-3">
                {t("diffItems")}: {diffs.length}
              </span>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setRejecting(true)} disabled={busy}>
                  {t("reject")}
                </Button>
                <Button onClick={approve} loading={busy} className="rounded-full px-6" data-action="approve">
                  {t("approve")}
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {rejecting && (
        <Dialog
          open
          onClose={() => setRejecting(false)}
          title={t("reject")}
          footer={
            <>
              <Button variant="secondary" onClick={() => setRejecting(false)} className="flex-1">
                {t("cancel")}
              </Button>
              <Button variant="danger" onClick={reject} loading={busy} className="flex-1">
                {t("reject")}
              </Button>
            </>
          }
        >
          <Textarea label={t("note")} value={note} onChange={(e) => setNote(e.target.value)} rows={3} />
        </Dialog>
      )}
    </motion.section>
  );
}

function HistoryRow({ c }: { c: Count }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  return (
    <div className="flex items-center gap-3 border-b border-line px-4 py-3 text-[13px]">
      <span className={cn("rounded-full px-2.5 py-1 text-[12px] font-semibold", c.status === "approved" ? "bg-action-soft text-success-ink" : "bg-danger-soft text-danger-ink")}>{c.status === "approved" ? t("approved") : t("rejected")}</span>
      <span className="min-w-0 flex-1 truncate">
        {pick(c.branch, "name", locale)} · {pick(c.location, "name", locale)} · {c.staff?.name ?? ""}
        {c.note ? ` · ${c.note}` : ""}
      </span>
      <bdi className="font-semibold">{money3(c.varianceFils, locale)}</bdi>
      <span className="w-20 shrink-0 text-end text-[11px] text-ink-4">{timeAgo(c.reviewedAt ?? c.submittedAt, t, locale)}</span>
    </div>
  );
}
