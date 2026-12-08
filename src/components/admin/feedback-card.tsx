"use client";

import { CarFront, Check, Clock3, Phone, ShoppingBag, Store, Utensils } from "@/components/ui/icons";
import { motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { usePortal } from "@/components/portal/portal-context";
import { Money } from "@/components/ui/money";
import { useToast } from "@/components/ui/toast";
import { adminDict } from "@/i18n/dictionaries/admin";
import { commonDict } from "@/i18n/dictionaries/common";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { areaOf, isLow, SLOW_MINUTES } from "@/lib/feedback";
import { AREA_TONE, StarRow } from "./feedback-bits";
import type { FeedbackRow } from "@/server/feedback";

export type FeedbackWire = Omit<FeedbackRow, "createdAt" | "resolvedAt" | "orderedAt"> & { createdAt: string; resolvedAt: string | null; orderedAt: string };

/** A guest's rating with the order behind it: what, where, how long, who made it, and the follow-up. */
export function FeedbackCard({ f }: { f: FeedbackWire }) {
  const t = useT(adminDict);
  const tc = useT(commonDict);
  const { locale } = useLocale();
  const { portal } = usePortal();
  const router = useRouter();
  const toast = useToast();
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const low = isLow(f.rating);
  const open = low && f.status === "new";
  const when = new Intl.DateTimeFormat(locale === "ar" ? "ar-JO-u-nu-latn" : "en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Amman" }).format(new Date(f.createdAt));
  const placeText = f.place.kind === "table" ? t("tableN", { label: f.place.label }) : f.place.kind === "drive" ? t("driveN", { n: f.place.n }) : t("fbTakeaway");
  const PlaceIcon = f.place.kind === "table" ? Utensils : f.place.kind === "drive" ? CarFront : ShoppingBag;
  const slow = f.waitMinutes !== null && f.waitMinutes > SLOW_MINUTES;
  const made = f.staff.filter((s) => s.role === "made" || s.role === "barista").map((s) => s.name);
  const served = f.staff.filter((s) => s.role === "served" || s.role === "cashier").map((s) => s.name);

  const resolve = async () => {
    setBusy(true);
    try {
      await api(`/api/admin/feedback/${f.id}`, { method: "POST", body: { note: note.trim() || null }, app: portal });
      toast.success(t("fbResolvedToast"));
      setWriting(false);
      router.refresh();
    } catch {
      toast.error(t("fbResolveFailed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.article layout className={cn("rounded-tile border bg-surface p-4", open ? "border-danger/50" : "border-line")} data-feedback={f.id} data-rating={f.rating}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <StarRow n={f.rating} size={18} />
        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-bold", low ? (open ? "bg-danger-soft text-danger-ink" : "bg-control text-ink-2") : "bg-action-soft text-success-ink")}>
          {low ? (open ? t("fbNeedsFollowUp") : t("fbFollowedUp")) : t("fbHappy")}
        </span>
        <span className="ms-auto text-xs text-ink-3">{when}</span>
      </header>

      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-2">
        <span className="inline-flex items-center gap-1 rounded-full bg-control px-2 py-0.5 text-[12.5px] font-bold text-ink" data-branch>
          <Store className="size-3.5" aria-hidden />
          {pick({ nameAr: f.branchAr, nameEn: f.branchEn }, "name", locale)}
        </span>
        <span className="inline-flex items-center gap-1">
          <PlaceIcon className="size-3.5" aria-hidden />
          {placeText}
        </span>
        {f.guestName && <span className="font-semibold text-ink">{f.guestName}</span>}
        <span className="tabular">#{f.number}</span>
        <Money fils={f.total} className="text-ink-3" />
      </div>

      {(f.issues.length > 0 || f.praise.length > 0) && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {f.issues.map((i) => {
            const area = areaOf(i);
            return (
              <span key={i} className={cn("rounded-full border px-2.5 py-1 text-[12.5px] font-semibold", area ? AREA_TONE[area] : "")} data-issue={i}>
                {t(`fbArea_${area ?? "value"}` as "fbArea_bar")} · {t(`fbIssue_${i}` as "fbIssue_taste")}
              </span>
            );
          })}
          {f.praise.map((p) => (
            <span key={p} className="rounded-full border border-action/40 bg-action-soft px-2.5 py-1 text-[12.5px] font-semibold text-success-ink">
              {t(`fbPraise_${p}` as "fbPraise_taste")}
            </span>
          ))}
        </div>
      )}

      {f.comment && <p className="mt-3 rounded-control bg-field px-3 py-2 text-[14px] leading-relaxed" dir="auto">“{f.comment}”</p>}

      <dl className="mt-3 grid gap-x-4 gap-y-1.5 text-[12.5px] text-ink-2 sm:grid-cols-2">
        <div className="flex items-center gap-1.5">
          <Clock3 className={cn("size-3.5", slow && "text-danger-ink")} aria-hidden />
          <dt className="sr-only">{t("fbWait")}</dt>
          <dd className={cn(slow && "font-bold text-danger-ink")}>
            {f.waitMinutes === null ? t("fbWaitUnknown") : t("fbWaitN", { n: f.waitMinutes })}
            {f.prepMinutes !== null && <span className="text-ink-3"> · {t("fbPrepN", { n: f.prepMinutes })}</span>}
          </dd>
        </div>
        {made.length > 0 && (
          <div className="flex flex-wrap items-center gap-1" data-made-by>
            <dt className="text-ink-3">{t("fbMadeBy")}:</dt>
            <dd className="font-semibold text-ink">{made.join("، ")}</dd>
          </div>
        )}
        {served.length > 0 && (
          <div className="flex flex-wrap items-center gap-1" data-served-by>
            <dt className="text-ink-3">{t("fbServedBy")}:</dt>
            <dd className="font-semibold text-ink">{served.join("، ")}</dd>
          </div>
        )}
        <div className="sm:col-span-2 truncate text-ink-3">
          <dt className="sr-only">{t("fbItems")}</dt>
          <dd>{f.items.map((i) => `${i.qty > 1 ? `${i.qty}× ` : ""}${pick(i, "name", locale)}`).join("، ")}</dd>
        </div>
      </dl>

      {f.phone && (
        <div className={cn("mt-3 flex flex-wrap items-center gap-2 rounded-control px-3 py-2", f.callback && open ? "bg-season-soft" : "bg-field")}>
          <Phone className="size-4 text-season-ink" aria-hidden />
          <span className="text-[13px] font-semibold">{f.callback ? t("fbWantsCall") : t("fbLeftPhone")}</span>
          <a href={`tel:${f.phone}`} dir="ltr" className="tabular ms-auto rounded-full bg-action px-3 py-1.5 text-[13px] font-bold text-white" data-action="call-guest">
            {f.phone}
          </a>
        </div>
      )}

      {low && f.status === "resolved" && (
        <p className="mt-3 flex items-start gap-1.5 text-[12.5px] text-ink-2">
          <Check className="mt-0.5 size-3.5 shrink-0 text-success-ink" aria-hidden />
          <span>
            {t("fbResolvedBy", { name: f.resolvedByName ?? "—" })}
            {f.resolution && <span className="text-ink"> · {f.resolution}</span>}
          </span>
        </p>
      )}

      {open &&
        (writing ? (
          <div className="mt-3 flex flex-col gap-2">
            <textarea
              rows={2}
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("fbNotePlaceholder")}
              className="w-full resize-none rounded-control border border-line-strong bg-input px-3 py-2 text-[14px] focus:outline-none"
              autoFocus
            />
            <div className="flex gap-2">
              <button type="button" disabled={busy} onClick={resolve} className="min-h-11 flex-1 rounded-full bg-action px-4 text-sm font-bold text-white disabled:opacity-60" data-action="confirm-resolve">
                {t("fbMarkDone")}
              </button>
              <button type="button" onClick={() => setWriting(false)} className="min-h-11 rounded-full border border-line-strong px-4 text-sm font-semibold">
                {tc("cancel")}
              </button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setWriting(true)} className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-line-strong text-sm font-semibold hover:bg-control" data-action="resolve">
            <Check className="size-4" aria-hidden />
            {t("fbResolve")}
          </button>
        ))}
    </motion.article>
  );
}
