import type { Metadata } from "next";
import { PrintButton } from "@/components/admin/print-button";
import { publicOrigin, qrSvg, tableUrl } from "@/components/admin/qr";
import { adminDict } from "@/i18n/dictionaries/admin";
import { getT } from "@/i18n/server";
import { getTablesByIds, listTablesForAdmin } from "@/server/admin-tables";
import { requireOwnerPage } from "@/server/admin-auth";
import { getBranch } from "@/server/menu";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "QR" };

type Search = Promise<{ branch?: string; ids?: string }>;

/**
 * Printable QR sheet: one A4 page per table with the logo, its branch, the table number and QR code.
 * /admin/print/tables?ids=1,2  or  /admin/print/tables?branch=3 (all active tables of a branch).
 */
export default async function PrintTablesPage({ searchParams }: { searchParams: Search }) {
  await requireOwnerPage();
  const sp = await searchParams;
  const t = await getT(adminDict);
  const origin = await publicOrigin();

  const ids = (sp.ids ?? "")
    .split(",")
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);
  // Never a branch nobody asked for: its codes could end up on another branch's tables.
  const rows = ids.length ? await getTablesByIds(ids) : Number(sp.branch) > 0 ? (await listTablesForAdmin(Number(sp.branch))).filter((r) => r.active) : [];
  const branches = new Map<number, { nameAr: string; nameEn: string }>();
  for (const r of rows) if (!branches.has(r.branchId)) branches.set(r.branchId, await getBranch(r.branchId));
  const pages = await Promise.all(rows.map(async (r) => ({ ...r, branch: branches.get(r.branchId)!, svg: await qrSvg(tableUrl(origin, r.token), 1) })));

  return (
    <div className="min-h-dvh bg-bg py-8 print:bg-white print:py-0">
      <style>{`
        @page { size: A4; margin: 0; }
        @media print { html, body { background: #fff !important; } }
      `}</style>
      <div className="mx-auto mb-6 flex max-w-[210mm] items-center justify-between gap-4 px-4 print:hidden">
        <p className="text-sm text-ink-2">{t("printHint")}</p>
        <PrintButton auto={pages.length > 0} />
      </div>
      {pages.length === 0 && <p className="text-center text-ink-3 print:hidden">{t("noTables")}</p>}
      {pages.map((p) => (
        <section
          key={p.id}
          className="mx-auto mb-8 flex h-[297mm] w-[210mm] break-after-page flex-col items-center justify-between bg-white last:break-after-auto px-[18mm] py-[20mm] text-black shadow-pop print:mb-0 print:shadow-none"
        >
          <div className="flex flex-col items-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/cafeflow-icon-512.png" alt="CafeFlow" className="size-[34mm] rounded-[6mm]" />
            <p className="mt-[5mm] text-[15pt] font-bold tracking-[0.3em]" dir="ltr">
              CAFEFLOW
            </p>
            <p className="mt-[5mm] rounded-full border-[0.8mm] border-black px-[9mm] py-[2mm] text-[22pt] leading-tight font-bold" dir="rtl" data-branch={p.branchId}>
              فرع {p.branch.nameAr}
            </p>
          </div>
          <div className="flex flex-col items-center">
            <p className="text-[22pt] font-semibold" dir="rtl">
              طاولة
            </p>
            <p className="text-[96pt] leading-none font-bold tabular">{p.label}</p>
            <div className="mt-[8mm] size-[95mm] rounded-[6mm] border-[1.5mm] border-black p-[4mm] [&_svg]:size-full" dangerouslySetInnerHTML={{ __html: p.svg }} />
          </div>
          <div className="flex flex-col items-center text-center">
            <p className="text-[20pt] font-bold" dir="rtl">
              {t("scanToOrder")}
            </p>
            <p className="mt-[1mm] text-[13pt] text-neutral-600" dir="ltr">
              {t("scanToOrderEn")}
            </p>
            <p className="mt-[4mm] text-[11pt] tracking-wide text-neutral-600" dir="ltr">
              {p.branch.nameEn}
            </p>
          </div>
        </section>
      ))}
    </div>
  );
}
