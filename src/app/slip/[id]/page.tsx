import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { publicOrigin, qrSvg } from "@/components/admin/qr";
import { SlipPrint } from "@/components/inventory/slip-print";
import { db } from "@/db";
import { stockTransfers } from "@/db/schema";
import { pick } from "@/i18n/config";
import { invDict } from "@/i18n/dictionaries/inventory";
import { getLocale, getT } from "@/i18n/server";
import { getSession } from "@/server/auth";

export const dynamic = "force-dynamic";

/**
 * The delivery slip that goes with a shipment: where it goes, what's in it (names, not
 * quantities: the branch counts what arrived) and the QR code the branch scans to receive it.
 * Printed by whoever sent it; anyone signed in at either end (or the owner) can open it.
 */
export default async function SlipPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ print?: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const t = await getT(invDict);
  const locale = await getLocale();
  const x = await db.query.stockTransfers.findFirst({
    where: eq(stockTransfers.id, id),
    with: {
      lines: { with: { item: { columns: { nameAr: true, nameEn: true } } } },
      from: { columns: { nameAr: true, nameEn: true } },
      to: { columns: { nameAr: true, nameEn: true } },
      sender: { columns: { name: true } },
    },
  });
  if (!x) notFound();
  const sessions = await Promise.all((["bakery", "stock", "manager", "admin"] as const).map((p) => getSession(p)));
  const allowed = sessions.some((s) => s && (s.branchId === null || s.branchId === x.fromBranchId || s.branchId === x.toBranchId));
  if (!allowed) return <p className="mx-auto max-w-sm p-8 text-center text-ink-2">{t("slipSignIn")}</p>;

  const qr = await qrSvg(`${await publicOrigin()}/receive/${x.id}`, 2);
  const when = new Intl.DateTimeFormat(locale === "ar" ? "ar-JO-u-nu-latn" : "en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Amman" }).format(x.sentAt);
  return (
    <div className="slip mx-auto flex w-full max-w-[80mm] flex-col items-center gap-2 bg-white px-3 py-4 text-center text-black" data-slip={x.id}>
      <style>{`@media print { @page { margin: 4mm; } body { background: #fff !important; } .no-print { display: none !important; } }`}</style>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/cafeflow-icon-512.png" alt="CafeFlow" className="size-10 rounded-[9px]" />
      <p className="text-[18px] font-bold">{t("slipTitle")}</p>
      <p className="text-[13px]" dir="ltr">
        T-{x.id}
      </p>
      <div className="w-full border-y border-dashed border-black/60 py-2 text-[14px]">
        <p>
          {t("from")}: <b>{pick(x.from, "name", locale)}</b>
        </p>
        <p className="text-[20px] leading-tight">
          {t("to")}: <b>{pick(x.to, "name", locale)}</b>
        </p>
        <p className="text-[12px]">
          {when}
          {x.sender ? ` · ${t("slipSentBy", { name: x.sender.name })}` : ""}
        </p>
        {x.driverName && (
          <p className="mt-1 text-[13px] font-semibold" data-slip-driver>
            {t("driverLine", { name: x.driverName, plate: `⁦${x.driverPlate ?? "—"}⁩`, phone: `⁦${x.driverPhone ?? "—"}⁩` })}
          </p>
        )}
      </div>
      <div className="w-[52mm] max-w-full [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />
      <p className="text-[14px] font-bold">{t("slipScan")}</p>
      <div className="w-full border-t border-dashed border-black/60 pt-2 text-start text-[13px]">
        <p className="mb-1 font-bold">{t("slipItems", { n: x.lines.length })}</p>
        <ul className="list-inside list-disc">
          {x.lines.map((l) => (
            <li key={l.id}>{pick(l.item, "name", locale)}</li>
          ))}
        </ul>
        {x.note && <p className="mt-1">“{x.note}”</p>}
        <p className="mt-2 text-[11px]">{t("slipCounted")}</p>
      </div>
      {x.status !== "sent" && <p className="rounded-full border border-black px-3 py-0.5 text-[12px] font-bold">{t(x.status === "received" ? "received" : "cancelled")}</p>}
      <SlipPrint auto={(await searchParams).print === "1" && x.status === "sent"} />
    </div>
  );
}
