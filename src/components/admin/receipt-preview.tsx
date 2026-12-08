"use client";

import { motion } from "motion/react";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";

type Bilingual = { ar: string; en: string };
export type ReceiptPart = "header" | "footer" | null;

const SAMPLE = {
  ar: { branch: "وسط المدينة", order: "طلب #12", table: "طاولة 4", cashier: "الكاشير", cashierName: "كاشير 1", total: "المجموع", tax: "شامل ضريبة {rate}%", cash: "كاش", items: [["2× لاتيه", 7000], ["1× كرواسون", 2500]] as const },
  en: { branch: "Midtown", order: "Order #12", table: "Table 4", cashier: "Cashier", cashierName: "Cashier 1", total: "Total", tax: "Incl. {rate}% tax", cash: "Cash", items: [["2× Latte", 7000], ["1× Croissant", 2500]] as const },
};

/**
 * Live 80 mm receipt preview for the settings page, laid out like the POS print (receipt.tsx):
 * logo, header (first line bold), branch, order lines, total + tax, payment, footer, WhatsApp.
 * The part being edited is outlined so the change is easy to spot.
 */
export function ReceiptPreview({ header, footer, whatsapp, taxRate, locale, editing }: {
  header: Bilingual;
  footer: Bilingual;
  whatsapp: string;
  taxRate: number | null;
  locale: "ar" | "en";
  editing: ReceiptPart;
}) {
  const s = SAMPLE[locale];
  const m = (fils: number) => formatMoney(fils, locale);
  const total = s.items.reduce((sum, [, f]) => sum + f, 0);
  const tax = taxRate === null ? null : Math.round((total * taxRate) / (100 + taxRate));
  const headerLines = (locale === "ar" ? header.ar : header.en).split("\n").filter((l) => l.trim());
  const footerLines = (locale === "ar" ? footer.ar : footer.en).split("\n");
  const ring = (part: ReceiptPart) =>
    cn("-mx-1.5 rounded-[4px] px-1.5 py-0.5 transition-[box-shadow,background-color] duration-200", editing === part && "bg-amber-50 ring-2 ring-amber-400");
  const Dash = () => <div className="my-2.5 border-t border-dashed border-neutral-400" />;
  const Row = ({ l, r, strong, small }: { l: string; r: string; strong?: boolean; small?: boolean }) => (
    <div className={cn("flex justify-between gap-3", strong && "font-bold", small && "text-[11px] text-neutral-600")}>
      <span>{l}</span>
      <span className="tabular-nums" dir="ltr">
        {r}
      </span>
    </div>
  );

  return (
    <motion.div
      key={locale}
      initial={{ opacity: 0.4 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      dir={locale === "ar" ? "rtl" : "ltr"}
      lang={locale}
      className="rounded-[6px] bg-white px-4 py-5 text-[12px] leading-relaxed text-black shadow-pop"
      style={{ fontFamily: '"IBM Plex Sans Arabic", system-ui, sans-serif' }} // the font the POS prints with (pos.css)
    >
      <div className="flex flex-col items-center text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/cafeflow-icon-512.png" alt="" className="mb-1.5 size-10 rounded-[8px]" />
        <div className={cn("w-full", ring("header"))}>
          {headerLines.length ? (
            headerLines.map((l, i) => (
              <div key={i} className={cn("break-words", i === 0 && "text-[13px] font-bold")}>
                {l}
              </div>
            ))
          ) : (
            <div className="text-neutral-400">…</div>
          )}
        </div>
        <div className="text-neutral-600">{s.branch}</div>
      </div>
      <Dash />
      <div className="text-center text-[13px] font-bold">{s.order}</div>
      <Row l={s.table} r="19/11 14:05" small />
      <Row l={s.cashier} r={s.cashierName} small />
      <Dash />
      {s.items.map(([l, f]) => (
        <Row key={l} l={l} r={m(f)} />
      ))}
      <Dash />
      <Row l={s.total} r={m(total)} strong />
      <Row l={s.tax.replace("{rate}", taxRate === null ? "–" : String(taxRate))} r={tax === null ? "–" : m(tax)} small />
      <Dash />
      <Row l={s.cash} r={m(total)} />
      <Dash />
      <div className={cn("text-center", ring("footer"))}>
        {footerLines.some((l) => l.trim()) ? (
          footerLines.map((l, i) => (
            <div key={i} className="min-h-[1.2em] break-words">
              {l}
            </div>
          ))
        ) : (
          <div className="text-neutral-400">…</div>
        )}
      </div>
      {whatsapp.trim() && (
        <div className="mt-1.5 text-center text-neutral-600" dir="ltr">
          WhatsApp {whatsapp.trim()}
        </div>
      )}
    </motion.div>
  );
}
