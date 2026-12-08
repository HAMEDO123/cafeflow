"use client";

import { useEffect, useState } from "react";
import { Money } from "@/components/ui/money";
import { pick } from "@/i18n/config";
import { useLocale } from "@/i18n/client";
import type { OnlinePayView } from "@/server/online-pay";
import { CardLogos } from "@/components/legal/card-logos";
import { LegalFooter } from "@/components/legal/legal-footer";
import { PaymentEnded } from "./test-checkout";

type Props = { view: OnlinePayView; scriptUrl: string | null; brands: string; live: boolean; doneUrl: string };

declare global {
  interface Window {
    wpwlOptions?: Record<string, unknown>;
  }
}

/**
 * HyperPay's card form inside our page. The form and the card fields are HyperPay's own (its script
 * fills the <form class="paymentWidgets">), so the card number never reaches this server; when the
 * guest pays, HyperPay sends them to `doneUrl`, where the server checks the result with HyperPay.
 */
export function CardCheckout({ view, scriptUrl, brands, live, doneUrl }: Props) {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    if (!scriptUrl) return;
    window.wpwlOptions = {
      locale: ar ? "ar" : "en",
      style: "card",
      brandDetection: true,
      showCVVHint: true,
      onReady: () => setState("ready"),
    };
    const script = document.createElement("script");
    script.src = scriptUrl;
    script.async = true;
    script.onerror = () => setState("failed");
    document.body.appendChild(script);
    const slow = window.setTimeout(() => setState((s) => (s === "loading" ? "failed" : s)), 20_000);
    return () => {
      window.clearTimeout(slow);
      script.remove();
    };
  }, [scriptUrl, ar]);

  if (view.status !== "pending" || !scriptUrl) return <PaymentEnded view={view} />;

  return (
    <main className="mx-auto flex min-h-dvh max-w-[480px] flex-col gap-5 px-5 pt-[max(20px,env(safe-area-inset-top))] pb-8" data-card-checkout>
      {!live && (
        <p className="rounded-xl border border-dashed border-warning bg-warning-soft px-3 py-2 text-center text-[13px] font-semibold text-warning" dir="auto">
          {ar ? "وضع التجربة عند HyperPay: ما في دفع حقيقي. بطاقة تجربة: 4200 0000 0000 0000" : "HyperPay test mode: nothing is charged. Test card: 4200 0000 0000 0000"}
        </p>
      )}
      <header className="text-center">
        <p className="text-sm text-ink-3">
          CafeFlow · {pick({ nameAr: view.branchAr, nameEn: view.branchEn }, "name", locale)}
          {view.tableLabel ? ` · ${ar ? "طاولة" : "Table"} ${view.tableLabel}` : ""} · #{view.orderNumber}
        </p>
        <Money fils={view.amount + view.tip} className="mt-1 block text-4xl font-black" />
        {view.tip > 0 && (
          <p className="mt-1 text-sm text-ink-3">
            {ar ? "الفاتورة" : "Bill"} <Money fils={view.amount} /> + {ar ? "إكرامية" : "tip"} <Money fils={view.tip} />
          </p>
        )}
      </header>

      {state === "loading" && <p className="text-center text-sm text-ink-3">{ar ? "عم نفتح صفحة الدفع…" : "Opening the card form…"}</p>}
      {state === "failed" && (
        <p className="rounded-xl bg-danger-soft px-3 py-2 text-center text-sm font-semibold text-danger" role="alert">
          {ar ? "ما قدرنا نفتح صفحة الدفع. جرّب كمان مرة أو ادفع للكاشير." : "The card form didn't open. Try again or pay the cashier."}
        </p>
      )}
      {/* HyperPay's script fills this form; React never renders anything inside it. */}
      <div className="rounded-2xl bg-white p-3 text-black" dir="ltr" hidden={state === "failed"}>
        <form action={doneUrl} className="paymentWidgets" data-brands={brands} />
      </div>

      <div className="flex flex-col items-center gap-2 text-center text-xs text-ink-4">
        <CardLogos />
        <p>{ar ? "الدفع آمن ومشفّر عن طريق HyperPay مع تحقق 3-D Secure من بنكك، ومعلومات بطاقتك ما بتوصلنا." : "Encrypted, secure payment through HyperPay with 3-D Secure from your bank; your card details never reach us."}</p>
      </div>
      <button type="button" onClick={() => window.location.assign(view.returnPath)} className="h-12 text-sm text-ink-3 underline">
        {ar ? "رجوع للمنيو" : "Back to the menu"}
      </button>
      <LegalFooter className="pt-2" />
    </main>
  );
}
