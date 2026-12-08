"use client";

import Link from "next/link";
import { useLocale } from "@/i18n/client";
import { CardLogos } from "./card-logos";
import { LEGAL_DOCS, LEGAL_TITLES } from "./legal-content";

/** Links to the terms, privacy, refund and contact pages, with the accepted cards: under the menu and the payment pages. */
export function LegalFooter({ className = "" }: { className?: string }) {
  const { locale } = useLocale();
  const l = locale === "ar" ? "ar" : "en";
  return (
    <footer className={`flex flex-col items-center gap-3 px-4 py-8 text-center text-[12px] text-ink-4 ${className}`} data-legal-footer>
      <nav aria-label={l === "ar" ? "الشروط والسياسات" : "Terms and policies"} className="flex flex-wrap justify-center gap-x-4 gap-y-2">
        {LEGAL_DOCS.map((d) => (
          <Link key={d} href={`/legal/${d}`} className="underline-offset-4 hover:text-ink-2 hover:underline">
            {LEGAL_TITLES[d][l]}
          </Link>
        ))}
      </nav>
      <CardLogos />
      <p>
        © {new Date().getFullYear()} CafeFlow · {l === "ar" ? "الأسعار بالدينار الأردني" : "Prices in JOD"}
      </p>
    </footer>
  );
}
