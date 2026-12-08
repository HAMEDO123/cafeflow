import type { Metadata } from "next";
import { PrintButton } from "@/components/admin/print-button";
import { driveUrl, publicOrigin, qrSvg } from "@/components/admin/qr";
import { adminDict } from "@/i18n/dictionaries/admin";
import { getT } from "@/i18n/server";
import { tablesOverview } from "@/server/admin-tables";
import { requireOwnerPage } from "@/server/admin-auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Drive-thru QR" };

/** The branch's drive-thru poster (A4): its name, the code, and how it works in three steps. */
export default async function PrintDrivePage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  await requireOwnerPage();
  const sp = await searchParams;
  const t = await getT(adminDict);
  const branch = (await tablesOverview()).find((b) => String(b.id) === sp.branch && b.driveActive && b.driveToken) ?? null;
  const svg = branch ? await qrSvg(driveUrl(await publicOrigin(), branch.driveToken!), 1) : "";

  return (
    <div className="min-h-dvh bg-bg py-8 print:bg-white print:py-0">
      <style>{`
        @page { size: A4; margin: 0; }
        @media print { html, body { background: #fff !important; } }
      `}</style>
      <div className="mx-auto mb-6 flex max-w-[210mm] items-center justify-between gap-4 px-4 print:hidden">
        <p className="text-sm text-ink-2">{t("printHint")}</p>
        <PrintButton auto={!!branch} />
      </div>
      {!branch && <p className="text-center text-ink-3 print:hidden">{t("driveOff")}</p>}
      {branch && (
        <section className="mx-auto flex h-[297mm] w-[210mm] flex-col items-center justify-between overflow-hidden bg-white px-[16mm] py-[15mm] text-black shadow-pop print:shadow-none" data-branch={branch.id}>
          <div className="flex flex-col items-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/cafeflow-icon-512.png" alt="CafeFlow" className="size-[26mm] rounded-[5mm]" />
            <p className="mt-[4mm] rounded-full border-[0.8mm] border-black px-[8mm] py-[1.5mm] text-[20pt] leading-tight font-bold" dir="rtl">
              فرع {branch.nameAr}
            </p>
          </div>
          <div className="flex flex-col items-center">
            <p className="text-[58pt] leading-none font-black" dir="rtl">
              {t("drivePoster")}
            </p>
            <p className="mt-[2mm] text-[17pt] font-bold tracking-[0.35em]" dir="ltr">
              DRIVE-THRU
            </p>
            <div className="mt-[7mm] size-[104mm] rounded-[7mm] border-[2mm] border-black p-[4mm] [&_svg]:size-full" dangerouslySetInnerHTML={{ __html: svg }} />
            <p className="mt-[6mm] text-[26pt] leading-tight font-black" dir="rtl">
              {t("drivePosterScan")}
            </p>
            <p className="mt-[1mm] text-[14pt] text-neutral-600" dir="ltr">
              {t("drivePosterScanEn")}
            </p>
          </div>
          <ol className="grid w-full grid-cols-3 gap-[5mm]" dir="rtl">
            {[t("driveStep1"), t("driveStep2"), t("driveStep3")].map((step, i) => (
              <li key={step} className="flex flex-col items-center gap-[2mm] rounded-[5mm] bg-neutral-100 px-[3mm] py-[5mm] text-center">
                <span className="grid size-[12mm] place-items-center rounded-full bg-black text-[17pt] font-black text-white tabular">{i + 1}</span>
                <span className="text-[14pt] leading-snug font-bold">{step}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
