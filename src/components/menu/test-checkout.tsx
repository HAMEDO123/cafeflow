"use client";

import { motion } from "motion/react";
import { useState } from "react";
import { Money } from "@/components/ui/money";
import { pick } from "@/i18n/config";
import { useLocale } from "@/i18n/client";
import type { OnlinePayView } from "@/server/online-pay";

/**
 * Test mode only: what the payment company's page will be (card number or Apple Pay). Nothing is
 * charged; "Pay" tells the system the payment went through, "Cancel" that it didn't.
 */
export function TestCheckout({ view }: { view: OnlinePayView }) {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [busy, setBusy] = useState(false);
  const back = (q: string) => window.location.assign(`${view.returnPath}?${q}`);
  const finish = async (ok: boolean) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/pay/test/${view.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ok }) });
      const v = (await r.json()) as OnlinePayView;
      back(v.status === "paid" ? `paid=${view.id}` : "payfail=1");
    } catch {
      setBusy(false);
    }
  };
  if (view.status !== "pending") return <PaymentEnded view={view} />;
  return (
    <main className="mx-auto flex min-h-dvh max-w-[440px] flex-col gap-5 px-5 pt-[max(20px,env(safe-area-inset-top))] pb-8" data-test-checkout>
      <p className="rounded-xl border border-dashed border-warning bg-warning-soft px-3 py-2 text-center text-[13px] font-semibold text-warning">
        {ar ? "وضع التجربة: ما في دفع حقيقي، هاي الصفحة مكان صفحة شركة الدفع" : "Test mode: nothing is charged. The payment company's page goes here."}
      </p>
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
      <motion.button type="button" whileTap={{ scale: 0.97 }} disabled={busy} onClick={() => finish(true)} className="h-14 rounded-xl bg-invert text-[17px] font-semibold text-invert-ink disabled:opacity-60" data-pay-apple>
        Apple Pay
      </motion.button>
      <div className="flex items-center gap-3 text-xs text-ink-4">
        <span className="h-px flex-1 bg-line" />
        {ar ? "أو بالبطاقة" : "or by card"}
        <span className="h-px flex-1 bg-line" />
      </div>
      <div className="flex flex-col gap-2.5">
        <input readOnly value="4242 4242 4242 4242" className="h-12 rounded-xl border border-line-2 bg-field px-4 font-mono tracking-wider" dir="ltr" aria-label="Card number" />
        <div className="grid grid-cols-2 gap-2.5">
          <input readOnly value="12 / 29" className="h-12 rounded-xl border border-line-2 bg-field px-4 font-mono" dir="ltr" aria-label="Expiry" />
          <input readOnly value="123" className="h-12 rounded-xl border border-line-2 bg-field px-4 font-mono" dir="ltr" aria-label="CVC" />
        </div>
      </div>
      <motion.button type="button" whileTap={{ scale: 0.97 }} disabled={busy} onClick={() => finish(true)} className="h-14 rounded-full bg-action text-[16px] font-bold text-white disabled:opacity-60" data-pay-card>
        {ar ? "ادفع " : "Pay "}
        <Money fils={view.amount + view.tip} />
      </motion.button>
      <button type="button" disabled={busy} onClick={() => finish(false)} className="h-12 text-sm text-ink-3 underline disabled:opacity-60" data-pay-cancel>
        {ar ? "إلغاء (كأنه الدفع فشل)" : "Cancel (as if the payment failed)"}
      </button>
    </main>
  );
}

/** A payment that is no longer open (paid, failed or cancelled): say so and go back to the menu. */
export function PaymentEnded({ view }: { view: OnlinePayView }) {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const paid = view.status === "paid";
  return (
    <main className="mx-auto grid min-h-dvh max-w-[440px] place-items-center px-5 text-center">
      <div className="flex flex-col gap-4">
        <p className="text-lg font-bold">{paid ? (ar ? "هالدفعة تمّت" : "This payment is done") : ar ? "هالدفعة انتهت" : "This payment has ended"}</p>
        <button type="button" onClick={() => window.location.assign(`${view.returnPath}?${paid ? `paid=${view.id}` : "payfail=1"}`)} className="h-12 rounded-full bg-action px-6 font-bold text-white">
          {ar ? "ارجع للمنيو" : "Back to the menu"}
        </button>
      </div>
    </main>
  );
}
