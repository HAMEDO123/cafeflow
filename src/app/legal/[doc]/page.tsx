import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CardLogos } from "@/components/legal/card-logos";
import { businessLines, LEGAL_DOCS, LEGAL_TITLES, legalPage, type LegalDoc, type LegalLocale } from "@/components/legal/legal-content";
import { getLocale } from "@/i18n/server";
import { getSettings } from "@/server/settings";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ doc: string }>; searchParams: Promise<{ lang?: string }> };

const isDoc = (d: string): d is LegalDoc => (LEGAL_DOCS as readonly string[]).includes(d);

async function langOf(searchParams: Props["searchParams"]): Promise<LegalLocale> {
  const q = (await searchParams).lang;
  if (q === "ar" || q === "en") return q;
  return (await getLocale()) === "en" ? "en" : "ar";
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { doc } = await params;
  if (!isDoc(doc)) return {};
  return { title: `${LEGAL_TITLES[doc][await langOf(searchParams)]} · CafeFlow` };
}

/** /legal/terms · privacy · refund · contact  (public): the pages payment companies check for. ?lang=en|ar picks the language. */
export default async function LegalPageView({ params, searchParams }: Props) {
  const { doc } = await params;
  if (!isDoc(doc)) notFound();
  const l = await langOf(searchParams);
  const ar = l === "ar";
  const s = await getSettings();
  const page = legalPage(doc, l, s.business, s.whatsapp);
  const lines = businessLines(s.business, l);
  return (
    <main lang={l} dir={ar ? "rtl" : "ltr"} className="mx-auto flex min-h-dvh max-w-[760px] flex-col gap-6 px-4 pt-[max(24px,env(safe-area-inset-top))] pb-12" data-legal={doc}>
      <header className="flex items-center justify-between gap-3">
        <Link href="/menu" className="text-sm font-semibold text-ink-3 hover:text-ink">
          CafeFlow
        </Link>
        <Link href={`/legal/${doc}?lang=${ar ? "en" : "ar"}`} className="rounded-full border border-line px-3 py-1.5 text-[12px] font-semibold text-ink-2 hover:text-ink" hrefLang={ar ? "en" : "ar"}>
          {ar ? "English" : "عربي"}
        </Link>
      </header>

      <nav aria-label={ar ? "الصفحات" : "Pages"} className="flex flex-wrap gap-2">
        {LEGAL_DOCS.map((d) => (
          <Link
            key={d}
            href={`/legal/${d}?lang=${l}`}
            aria-current={d === doc ? "page" : undefined}
            className={`rounded-full px-3 py-1.5 text-[13px] font-semibold ${d === doc ? "bg-ink text-bg" : "bg-control text-ink-2 hover:text-ink"}`}
          >
            {LEGAL_TITLES[d][l]}
          </Link>
        ))}
      </nav>

      <article className="flex flex-col gap-5">
        <h1 className="text-[clamp(26px,6vw,34px)] font-bold leading-tight">{page.title}</h1>
        <p className="text-[15px] leading-relaxed text-ink-2">{page.intro}</p>
        {page.sections.map((sec) => (
          <section key={sec.title} className="flex flex-col gap-2">
            <h2 className="text-[17px] font-bold">{sec.title}</h2>
            {sec.body.map((p) => (
              <p key={p} className="text-[15px] leading-relaxed text-ink-2">
                {p}
              </p>
            ))}
          </section>
        ))}

        {(doc === "contact" || lines.length > 0) && (
          <section className="flex flex-col gap-2 rounded-2xl border border-line p-4" data-business>
            <h2 className="text-[17px] font-bold">{ar ? "معلومات التاجر" : "Merchant details"}</h2>
            <dl className="grid gap-x-4 gap-y-1.5 text-[14px] sm:grid-cols-[auto_1fr]">
              {lines.map((x) => (
                <div key={x.label} className="contents">
                  <dt className="text-ink-3">{x.label}</dt>
                  <dd dir={x.ltr ? "ltr" : undefined} className={x.ltr ? (ar ? "text-end sm:text-start" : "") : ""}>
                    {x.href ? (
                      <a href={x.href} className="underline underline-offset-4">
                        {x.value}
                      </a>
                    ) : (
                      x.value
                    )}
                  </dd>
                </div>
              ))}
              {s.whatsapp && (
                <div className="contents">
                  <dt className="text-ink-3">WhatsApp</dt>
                  <dd dir="ltr" className={ar ? "text-end sm:text-start" : ""}>
                    <a href={`https://wa.me/962${s.whatsapp.replace(/\D/g, "").replace(/^0/, "")}`} className="underline underline-offset-4">
                      {s.whatsapp}
                    </a>
                  </dd>
                </div>
              )}
              <div className="contents">
                <dt className="text-ink-3">{ar ? "بلد الإقامة" : "Country of domicile"}</dt>
                <dd>{ar ? "المملكة الأردنية الهاشمية" : "Hashemite Kingdom of Jordan"}</dd>
              </div>
            </dl>
          </section>
        )}
      </article>

      <footer className="mt-auto flex flex-col items-center gap-3 border-t border-line pt-6 text-center text-[12px] text-ink-4">
        <CardLogos />
        <p>
          © {new Date().getFullYear()} CafeFlow · {ar ? "الأسعار بالدينار الأردني (JOD)" : "Prices in Jordanian Dinars (JOD)"}
        </p>
      </footer>
    </main>
  );
}
