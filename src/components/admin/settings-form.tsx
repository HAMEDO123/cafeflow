"use client";

import { useState } from "react";
import { Button, Input, Textarea } from "@/components/ui";
import { adminDict } from "@/i18n/dictionaries/admin";
import { useT } from "@/i18n/client";
import { ReceiptPreview, type ReceiptPart } from "./receipt-preview";
import { PageHeader, Panel, Switch, useAdminApi } from "./ui";

type Bilingual = { ar: string; en: string };
type Business = { legalName: Bilingual; address: Bilingual; registration: string; taxNumber: string; phone: string; email: string };
type AppSetting = { enabled: boolean; commissionPct: number };
const APPS = ["talabat", "careem"] as const;
export type SettingsValues = {
  taxRate: number;
  whatsapp: string;
  receiptHeader: Bilingual;
  receiptFooter: Bilingual;
  featuredSection: { nameAr: string; nameEn: string };
  business: Business;
  deliveryApps: { talabat: AppSetting; careem: AppSetting };
};

export function SettingsForm({ initial }: { initial: SettingsValues }) {
  const t = useT(adminDict);
  const { call, busy } = useAdminApi();
  const [v, setV] = useState(initial);
  const setBiz = (patch: Partial<Business>) => setV((cur) => ({ ...cur, business: { ...cur.business, ...patch } }));
  const [commission, setCommission] = useState({ talabat: String(initial.deliveryApps.talabat.commissionPct), careem: String(initial.deliveryApps.careem.commissionPct) });
  const pctOk = (s: string) => s.trim() !== "" && Number.isFinite(Number(s)) && Number(s) >= 0 && Number(s) <= 60;
  const appsValid = APPS.every((a) => pctOk(commission[a]));
  const [taxText, setTaxText] = useState(String(initial.taxRate));
  const taxRate = Number(taxText);
  const taxValid = taxText.trim() !== "" && Number.isFinite(taxRate) && taxRate >= 0 && taxRate <= 50;
  const [previewLocale, setPreviewLocale] = useState<"ar" | "en">("ar");
  const [editing, setEditing] = useState<ReceiptPart>(null);
  // Focusing a receipt field shows the preview in that field's language and outlines that part.
  const editProps = (part: Exclude<ReceiptPart, null>, l: "ar" | "en") => ({
    onFocus: () => {
      setEditing(part);
      setPreviewLocale(l);
    },
    onBlur: () => setEditing(null),
  });

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!taxValid || !appsValid) return;
        const deliveryApps = {
          talabat: { enabled: v.deliveryApps.talabat.enabled, commissionPct: Number(commission.talabat) },
          careem: { enabled: v.deliveryApps.careem.enabled, commissionPct: Number(commission.careem) },
        };
        await call("/api/admin/settings", { method: "PUT", body: { ...v, taxRate, deliveryApps }, success: t("saved") });
      }}
      className="pb-24"
    >
      <PageHeader title={t("settingsTitle")} subtitle={t("settingsSubtitle")} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={t("taxRate")} hint={t("taxHint")}>
          <Input
            aria-label={t("taxRate")}
            value={taxText}
            onChange={(e) => setTaxText(e.target.value)}
            inputMode="decimal"
            dir="ltr"
            error={taxValid ? undefined : "0 – 50"}
            name="taxRate"
          />
        </Panel>
        <Panel title={t("contact")}>
          <Input label={t("whatsapp")} value={v.whatsapp} onChange={(e) => setV({ ...v, whatsapp: e.target.value })} inputMode="tel" dir="ltr" name="whatsapp" />
        </Panel>

        <Panel title={t("business")} hint={t("businessHint")} className="lg:col-span-2">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label={`${t("legalName")} · ${t("inArabic")}`} value={v.business.legalName.ar} onChange={(e) => setBiz({ legalName: { ...v.business.legalName, ar: e.target.value } })} dir="rtl" maxLength={120} name="legalNameAr" />
            <Input label={`${t("legalName")} · ${t("inEnglish")}`} value={v.business.legalName.en} onChange={(e) => setBiz({ legalName: { ...v.business.legalName, en: e.target.value } })} dir="ltr" maxLength={120} name="legalNameEn" />
            <Input label={`${t("address")} · ${t("inArabic")}`} value={v.business.address.ar} onChange={(e) => setBiz({ address: { ...v.business.address, ar: e.target.value } })} dir="rtl" maxLength={300} name="addressAr" />
            <Input label={`${t("address")} · ${t("inEnglish")}`} value={v.business.address.en} onChange={(e) => setBiz({ address: { ...v.business.address, en: e.target.value } })} dir="ltr" maxLength={300} name="addressEn" />
            <Input label={t("registration")} value={v.business.registration} onChange={(e) => setBiz({ registration: e.target.value })} dir="ltr" maxLength={40} name="registration" />
            <Input label={t("taxNumber")} value={v.business.taxNumber} onChange={(e) => setBiz({ taxNumber: e.target.value })} dir="ltr" maxLength={40} name="taxNumber" />
            <Input label={t("businessPhone")} value={v.business.phone} onChange={(e) => setBiz({ phone: e.target.value })} inputMode="tel" dir="ltr" maxLength={30} name="businessPhone" />
            <Input label={t("businessEmail")} value={v.business.email} onChange={(e) => setBiz({ email: e.target.value })} inputMode="email" type="email" dir="ltr" maxLength={120} name="businessEmail" />
          </div>
        </Panel>

        <Panel title={t("deliveryApps")} hint={t("deliveryAppsHint")} className="lg:col-span-2">
          <div className="grid gap-4 sm:grid-cols-2">
            {APPS.map((a) => (
              <div key={a} className="flex items-end gap-3 rounded-2xl border border-line p-3" data-app-setting={a}>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-[15px] font-bold">{t(a)}</span>
                  <Input
                    label={t("commissionPct")}
                    value={commission[a]}
                    onChange={(e) => setCommission({ ...commission, [a]: e.target.value })}
                    inputMode="decimal"
                    dir="ltr"
                    error={pctOk(commission[a]) ? undefined : "0 – 60"}
                    name={`commission-${a}`}
                  />
                </div>
                <Switch
                  checked={v.deliveryApps[a].enabled}
                  onChange={(on) => setV({ ...v, deliveryApps: { ...v.deliveryApps, [a]: { ...v.deliveryApps[a], enabled: on } } })}
                  label={t(a)}
                />
              </div>
            ))}
          </div>
        </Panel>

        <Panel title={t("receipt")} className="lg:col-span-2">
          <div className="grid gap-5 lg:grid-cols-[1fr_280px]">
            <div className="grid gap-4 sm:grid-cols-2">
              <Textarea
                label={`${t("receiptHeader")} · ${t("inArabic")}`}
                value={v.receiptHeader.ar}
                {...editProps("header", "ar")}
                onChange={(e) => setV({ ...v, receiptHeader: { ...v.receiptHeader, ar: e.target.value } })}
                dir="rtl"
                rows={3}
                maxLength={500}
              />
              <Textarea
                label={`${t("receiptHeader")} · ${t("inEnglish")}`}
                value={v.receiptHeader.en}
                {...editProps("header", "en")}
                onChange={(e) => setV({ ...v, receiptHeader: { ...v.receiptHeader, en: e.target.value } })}
                dir="ltr"
                rows={3}
                maxLength={500}
              />
              <Textarea
                label={`${t("receiptFooter")} · ${t("inArabic")}`}
                value={v.receiptFooter.ar}
                {...editProps("footer", "ar")}
                onChange={(e) => setV({ ...v, receiptFooter: { ...v.receiptFooter, ar: e.target.value } })}
                dir="rtl"
                rows={3}
                maxLength={500}
              />
              <Textarea
                label={`${t("receiptFooter")} · ${t("inEnglish")}`}
                value={v.receiptFooter.en}
                {...editProps("footer", "en")}
                onChange={(e) => setV({ ...v, receiptFooter: { ...v.receiptFooter, en: e.target.value } })}
                dir="ltr"
                rows={3}
                maxLength={500}
              />
            </div>
            {/* 80 mm receipt preview: updates as you type, in the language of the field being edited */}
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-ink-2">{t("receiptPreview")}</p>
                <div className="flex rounded-full border border-line p-0.5" role="group" aria-label={t("receiptPreview")}>
                  {(["ar", "en"] as const).map((l) => (
                    <button
                      key={l}
                      type="button"
                      aria-pressed={previewLocale === l}
                      onClick={() => setPreviewLocale(l)}
                      className={`h-8 rounded-full px-3 text-[12px] font-semibold transition-colors ${previewLocale === l ? "bg-ink text-bg" : "text-ink-2 hover:text-ink"}`}
                    >
                      {l === "ar" ? t("inArabic") : t("inEnglish")}
                    </button>
                  ))}
                </div>
              </div>
              <ReceiptPreview
                header={v.receiptHeader}
                footer={v.receiptFooter}
                whatsapp={v.whatsapp}
                taxRate={taxValid ? taxRate : null}
                locale={previewLocale}
                editing={editing}
              />
            </div>
          </div>
        </Panel>

        <Panel title={t("featuredSection")} hint={t("featuredSectionHint")} className="lg:col-span-2">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label={t("inArabic")}
              value={v.featuredSection.nameAr}
              onChange={(e) => setV({ ...v, featuredSection: { ...v.featuredSection, nameAr: e.target.value } })}
              dir="rtl"
              maxLength={60}
            />
            <Input
              label={t("inEnglish")}
              value={v.featuredSection.nameEn}
              onChange={(e) => setV({ ...v, featuredSection: { ...v.featuredSection, nameEn: e.target.value } })}
              dir="ltr"
              maxLength={60}
            />
          </div>
        </Panel>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-bg/90 backdrop-blur md:start-64">
        <div className="mx-auto flex max-w-[1600px] justify-end px-4 py-3 md:px-8">
          <Button type="submit" loading={busy} disabled={!taxValid} className="min-w-40 rounded-full">
            {t("saveSettings")}
          </Button>
        </div>
      </div>
    </form>
  );
}
