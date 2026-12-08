import Image from "next/image";
import { notFound } from "next/navigation";
import { RatePage } from "@/components/menu/rate-order";
import { LocaleToggle } from "@/components/ui/locale-toggle";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { pick } from "@/i18n/config";
import { menuDict } from "@/i18n/dictionaries/menu";
import { getLocale, getT } from "@/i18n/server";
import { feedbackContext, type FeedbackContext } from "@/server/feedback";

export const dynamic = "force-dynamic";

/** /r/<code>: rate an order from a link (printed on a receipt, sent in a message). */
export default async function RateOrderPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  let ctx: FeedbackContext;
  try {
    ctx = await feedbackContext(code);
  } catch {
    notFound();
  }
  const [t, locale] = await Promise.all([getT(menuDict), getLocale()]);
  const place = ctx.order.place;
  const where = place.kind === "table" ? t("orderNumberTable", { number: ctx.order.number, label: place.label }) : place.kind === "drive" ? `${t("drive")} · ${place.n}` : `#${ctx.order.number}`;
  return (
    <main className="mx-auto flex min-h-dvh max-w-[560px] flex-col gap-5 bg-bg px-5 pt-[max(18px,env(safe-area-inset-top))] pb-[max(24px,env(safe-area-inset-bottom))]">
      <div className="flex items-center justify-between">
        <Image src="/cafeflow-icon-512.png" alt="CafeFlow" width={40} height={40} className="rounded-[10px]" priority />
        <div className="flex items-center gap-3">
          <LocaleToggle />
          <ThemeToggle />
        </div>
      </div>
      <div className="text-center">
        <h1 className="text-[24px] font-bold">{t("rateTitle")}</h1>
        <p className="mt-1 text-[13px] text-ink-3">
          {where} · {t("atBranch", { branch: pick(ctx.branch, "name", locale) })}
        </p>
        <p className="mt-1 text-[13px] text-ink-2">{ctx.order.items.map((i) => `${i.qty > 1 ? `${i.qty}× ` : ""}${pick(i, "name", locale)}`).join("، ")}</p>
      </div>
      <RatePage code={code} rated={ctx.rated} mayRate={ctx.mayRate} />
    </main>
  );
}
