"use client";

import { BookOpen, ChevronLeft, Database, QrCode, type LucideIcon } from "@/components/ui/icons";
import { motion } from "motion/react";
import Link from "next/link";
import { PortalIcon } from "@/components/portal/portal-meta";
import { LocaleToggle, ThemeToggle } from "@/components/ui";
import { portalsDict } from "@/i18n/dictionaries/portals";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { fadeUp, stagger } from "@/lib/motion";
import { PORTAL_PATH, type Portal } from "@/lib/portals";

export type LauncherTable = { label: string; token: string; branchAr: string; branchEn: string };

const GROUPS: { key: "branch" | "bakery" | "management"; portals: Portal[] }[] = [
  { key: "branch", portals: ["pos", "waiter", "bar", "stock"] },
  { key: "bakery", portals: ["bakery"] },
  { key: "management", portals: ["manager", "admin"] },
];

/** "/" : one door per job, grouped by where people work. No sign-in details are ever shown here. */
export function Launcher({ table, dbOk }: { table: LauncherTable | null; dbOk: boolean }) {
  const t = useT(portalsDict);
  const { locale } = useLocale();
  return (
    <main className="mx-auto min-h-dvh max-w-3xl px-4 pt-[max(16px,env(safe-area-inset-top))] pb-12 sm:px-6">
      <header className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/cafeflow-icon-512.png" alt="" className="size-11 shrink-0 rounded-[12px] border border-line" />
        <p className="min-w-0 flex-1 truncate text-[15px] font-bold">CafeFlow</p>
        <ThemeToggle />
        <LocaleToggle />
      </header>

      <h1 className="mt-8 text-[30px] leading-tight font-bold tracking-tight sm:text-[38px]">{t("title")}</h1>
      <p className="mt-1.5 text-[15px] text-ink-2">{t("subtitle")}</p>

      {!dbOk && (
        <p role="alert" className="mt-6 flex items-center gap-2.5 rounded-[14px] border border-danger bg-danger-soft px-4 py-3 text-[14px] font-semibold text-danger-ink">
          <Database className="size-5 shrink-0" aria-hidden />
          {t("dbDown")}
        </p>
      )}

      <motion.div variants={stagger(0.05, 0.05)} initial="hidden" animate="show" className="mt-8 flex flex-col gap-7">
        {GROUPS.map((g) => (
          <section key={g.key} data-group={g.key}>
            <h2 className="mb-2.5 text-[13px] font-bold text-ink-3">{t(`group_${g.key}`)}</h2>
            <ul className={cn("grid gap-3", g.portals.length > 1 && "sm:grid-cols-2")}>
              {g.portals.map((p) => (
                <Door key={p} href={PORTAL_PATH[p]} launch={p} icon={<PortalIcon portal={p} className="size-12" />} title={t(`name_${p}`)} desc={t(`desc_${p}`)} />
              ))}
            </ul>
          </section>
        ))}
        <section data-group="guests">
          <h2 className="mb-2.5 text-[13px] font-bold text-ink-3">{t("group_guests")}</h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            <Door href="/menu" launch="menu" icon={<Plain icon={BookOpen} />} title={t("menuTitle")} desc={t("menuDesc")} />
            {table && <Door href={`/t/${table.token}`} launch="qr" icon={<Plain icon={QrCode} />} title={t("tableTitle")} desc={t("tableDesc", { label: table.label, branch: locale === "ar" ? table.branchAr : table.branchEn })} />}
          </ul>
        </section>
      </motion.div>
    </main>
  );
}

const Plain = ({ icon: Icon }: { icon: LucideIcon }) => (
  <span className="grid size-12 shrink-0 place-items-center rounded-[13px] border border-line bg-field text-ink-2">
    <Icon className="size-[22px]" aria-hidden />
  </span>
);

function Door({ href, launch, icon, title, desc }: { href: string; launch: string; icon: React.ReactNode; title: string; desc: string }) {
  return (
    <motion.li variants={fadeUp}>
      <Link href={href} data-launch={launch} className="group flex h-full min-h-20 items-center gap-4 rounded-tile border border-line bg-surface p-4 transition-colors hover:border-season">
        {icon}
        <span className="min-w-0 flex-1">
          <span className="block text-[17px] font-bold">{title}</span>
          <span className="mt-0.5 block text-[13px] leading-snug text-ink-3">{desc}</span>
        </span>
        <ChevronLeft className="size-5 shrink-0 text-ink-4 transition-colors group-hover:text-season-ink ltr:rotate-180" aria-hidden />
      </Link>
    </motion.li>
  );
}
