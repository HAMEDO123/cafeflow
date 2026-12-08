"use client";

import { Percent, Plus, Trash2 } from "@/components/ui/icons";
import { useEffect, useState } from "react";
import { Button, Chip, Input } from "@/components/ui";
import { adminDict } from "@/i18n/dictionaries/admin";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { formatMoney } from "@/lib/money";
import { ammanNow, offerIsOn, withOffer, type OfferRule } from "@/lib/offers";
import type { BranchOption } from "./branch-select";
import { Check, IconButton, Panel, Switch, useAdminApi, useConfirm } from "./ui";

const DAYS = [0, 1, 2, 3, 4, 5, 6] as const;
const toTime = (m: number | null) => (m === null ? "" : `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
const fromTime = (s: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

type Draft = { percent: string; allBranches: boolean; branchIds: number[]; startsOn: string; endsOn: string; days: number[]; from: string; to: string };
const emptyDraft = (): Draft => ({ percent: "", allBranches: true, branchIds: [], startsOn: "", endsOn: "", days: [], from: "", to: "" });

/**
 * Percent-off offers on one product: when (dates, days, hours), where (branches), switched on or off.
 * Saved right away (not with the product's Save button); open menus and POS screens pick it up by themselves.
 */
type OfferRow = OfferRule & { mine?: boolean };

export function OffersPanel({
  productId,
  basePrice,
  branches,
  panel = "admin",
  fixedBranchId = null,
}: {
  productId: number;
  basePrice: number;
  branches: BranchOption[];
  /** "manager": their branch only (fixedBranchId); offers set by the owner are shown but locked. */
  panel?: "admin" | "manager";
  fixedBranchId?: number | null;
}) {
  const listUrl = panel === "manager" ? `/api/manager/products/${productId}/offers` : `/api/admin/products/${productId}/offers`;
  const itemUrl = (id: number) => (panel === "manager" ? `/api/manager/offers/${id}` : `/api/admin/offers/${id}`);
  const canEdit = (o: OfferRow) => panel === "admin" || o.mine === true;
  const t = useT(adminDict);
  const { locale } = useLocale();
  const { call, busy } = useAdminApi();
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [offers, setOffers] = useState<OfferRow[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const load = async () => setOffers((await call<OfferRow[]>(listUrl, { refresh: false })) ?? []);
  useEffect(() => {
    void load();
    // once per product
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId]);

  const now = ammanNow();
  const status = (o: OfferRule) =>
    !o.active ? "offerOff" : o.endsOn && now.date > o.endsOn ? "offerEnded" : o.startsOn && now.date < o.startsOn ? "offerLater" : offerIsOn(o, null, now) ? "offerOnNow" : "offerWaiting";
  const dayName = (d: number) => t(`day_${d}` as "day_0");
  const describe = (o: OfferRule) =>
    [
      o.branchIds.length ? o.branchIds.map((id) => pick(branches.find((b) => b.id === id) ?? { nameAr: "?", nameEn: "?" }, "name", locale)).join("، ") : t("offerAllBranches"),
      o.startsOn || o.endsOn ? `${o.startsOn ?? "…"} → ${o.endsOn ?? "…"}` : t("offerNoEnd"),
      o.days.length ? o.days.map(dayName).join("، ") : null,
      o.fromMinute !== null ? `${toTime(o.fromMinute)}–${toTime(o.toMinute)}` : null,
    ]
      .filter(Boolean)
      .join(" · ");

  const save = async () => {
    if (!draft) return;
    const percent = Math.round(Number(draft.percent));
    const body = {
      percent,
      branchIds: fixedBranchId !== null ? [fixedBranchId] : draft.allBranches ? [] : draft.branchIds,
      startsOn: draft.startsOn || null,
      endsOn: draft.endsOn || null,
      days: draft.days,
      fromMinute: draft.from && draft.to ? fromTime(draft.from) : null,
      toMinute: draft.from && draft.to ? fromTime(draft.to) : null,
      active: true,
    };
    const out = await call<OfferRule>(listUrl, { body, success: t("offerSaved"), refresh: false });
    if (out) {
      setDraft(null);
      await load();
    }
  };

  const pct = Math.round(Number(draft?.percent));
  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          <span className="grid size-7 place-items-center rounded-full bg-season text-white">
            <Percent className="size-4" aria-hidden />
          </span>
          {t("offers")}
          {(offers ?? []).some((o) => status(o) === "offerOnNow") && <span className="rounded-full bg-danger px-2 py-0.5 text-[11px] font-bold text-white">{t("offerOnNow")}</span>}
        </span>
      }
      hint={t("offersHint")}
      className="border-2 border-season bg-season-soft/40 shadow-[0_0_0_4px_color-mix(in_oklab,var(--color-season)_14%,transparent)]"
    >
      <div className="flex flex-col gap-3" data-offers-panel>
        {offers?.length === 0 && !draft && <p className="text-sm text-ink-3">{t("noOffers")}</p>}
        {offers?.map((o) => {
          const st = status(o);
          return (
            <div key={o.id} className="flex items-start gap-3 rounded-control border border-line bg-surface px-3 py-2.5" data-offer-row>
              <span dir="ltr" className="rounded-full bg-danger px-2.5 py-1 text-sm font-black text-white">-{o.percent}%</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">
                  {formatMoney(withOffer(basePrice, o.percent), locale)} <span className="text-xs font-normal text-ink-4 line-through">{formatMoney(basePrice, locale)}</span>
                </p>
                <p className="text-xs text-ink-3">{describe(o)}</p>
                <p className={st === "offerOnNow" ? "mt-0.5 text-xs font-bold text-success-ink" : "mt-0.5 text-xs text-ink-4"}>{t(st)}</p>
              </div>
              {!canEdit(o) ? (
                <span className="self-center rounded-full bg-control px-2.5 py-1 text-[11px] font-semibold text-ink-3" data-offer-locked>{t("offerByOwner")}</span>
              ) : (
              <>
              <Switch
                checked={o.active}
                onChange={async (v) => {
                  if (await call(itemUrl(o.id), { method: "PATCH", body: { active: v }, refresh: false })) await load();
                }}
                label={t("offerActive")}
              />
              <IconButton
                label={t("deleteOffer")}
                tone="danger"
                onClick={async () => {
                  if (!(await confirm({ title: t("deleteOffer"), danger: true }))) return;
                  if (await call(itemUrl(o.id), { method: "DELETE", refresh: false })) await load();
                }}
              >
                <Trash2 className="size-4" aria-hidden />
              </IconButton>
              </>
              )}
            </div>
          );
        })}

        {draft ? (
          <div className="flex flex-col gap-3 rounded-control border border-season-line bg-season-soft/40 p-3" data-offer-form>
            <div className="flex items-end gap-3">
              <Input label={t("offerPercent")} inputMode="numeric" dir="ltr" value={draft.percent} onChange={(e) => setDraft({ ...draft, percent: e.target.value.replace(/\D/g, "").slice(0, 2) })} className="w-28" />
              {pct >= 1 && pct <= 90 && (
                <p className="pb-3 text-sm text-ink-2">
                  {formatMoney(withOffer(basePrice, pct), locale)} <span className="text-ink-4 line-through">{formatMoney(basePrice, locale)}</span>
                </p>
              )}
            </div>

            {fixedBranchId === null && <div>
              <p className="mb-1 text-sm font-semibold">{t("offerWhere")}</p>
              <Check checked={draft.allBranches} onChange={(v) => setDraft({ ...draft, allBranches: v })} label={t("offerAllBranches")} />
              {!draft.allBranches &&
                branches.map((b) => (
                  <Check
                    key={b.id}
                    checked={draft.branchIds.includes(b.id)}
                    onChange={(on) => setDraft({ ...draft, branchIds: on ? [...draft.branchIds, b.id] : draft.branchIds.filter((x) => x !== b.id) })}
                    label={pick(b, "name", locale)}
                  />
                ))}
            </div>}

            <div className="grid grid-cols-2 gap-3">
              <Input label={t("offerFrom")} type="date" value={draft.startsOn} onChange={(e) => setDraft({ ...draft, startsOn: e.target.value })} />
              <Input label={t("offerTo")} type="date" value={draft.endsOn} onChange={(e) => setDraft({ ...draft, endsOn: e.target.value })} />
            </div>
            <p className="-mt-2 text-xs text-ink-3">{t("offerDatesHint")}</p>

            <div>
              <p className="mb-1.5 text-sm font-semibold">{t("offerDays")}</p>
              <div className="flex flex-wrap gap-1.5">
                {DAYS.map((d) => {
                  const on = draft.days.includes(d);
                  return (
                    <Chip key={d} active={on} onClick={() => setDraft({ ...draft, days: on ? draft.days.filter((x) => x !== d) : [...draft.days, d] })} className="text-sm">
                      {dayName(d)}
                    </Chip>
                  );
                })}
              </div>
              <p className="mt-1 text-xs text-ink-3">{t("offerDaysHint")}</p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Input label={t("offerHourFrom")} type="time" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
              <Input label={t("offerHourTo")} type="time" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
            </div>
            <p className="-mt-2 text-xs text-ink-3">{t("offerHoursHint")}</p>

            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setDraft(null)}>
                {t("offerCancel")}
              </Button>
              <Button onClick={save} loading={busy} disabled={!(pct >= 1 && pct <= 90) || (fixedBranchId === null && !draft.allBranches && draft.branchIds.length === 0)} data-offer-save>
                {t("saveOffer")}
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="season" start={<Plus className="size-4" aria-hidden />} onClick={() => setDraft(emptyDraft())} data-offer-new>
            {t("newOffer")}
          </Button>
        )}
      </div>
      {confirmDialog}
    </Panel>
  );
}
