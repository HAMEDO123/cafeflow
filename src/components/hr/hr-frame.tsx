"use client";

import { usePortal } from "@/components/portal/portal-context";
import { CalendarClock } from "@/components/ui/icons";
import { motion } from "motion/react";
import Link from "next/link";
import { useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/admin/ui";
import { useLiveRefresh } from "@/components/inventory/shared";
import { Button } from "@/components/ui";
import { hrDict } from "@/i18n/dictionaries/hr";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { useMyRequests } from "./my-requests";
import { SiteSelect, useQuery, type Site, type Tab } from "./shared";

/** Title, branch picker (owner) and tabs of the HR page. Refreshes by itself on every punch. */
export function HrFrame({ tab, tabs, owner, sites, branchId, needsBranch, pending, children }: { tab: Tab; tabs: Tab[]; owner: boolean; sites: Site[]; branchId: number | null; needsBranch: boolean; /** requests waiting for this person */ pending: number; children: ReactNode }) {
  const t = useT(hrDict);
  const router = useRouter();
  const { href, go } = useQuery();
  // Only "today" is live; a long report isn't recalculated on every punch.
  const live = tab === "today";
  const { portal, stream } = usePortal();
  // A manager's own leave (the owner has nobody to ask).
  const mine = useMyRequests(owner ? null : portal);
  useLiveRefresh(stream, (e) => {
    if (e.type === "hr.request") mine.onEvent();
    return (live && e.type === "attendance.punch") || (tab !== "reports" && e.type === "hr.request");
  });
  // Statuses also change with time ("not here yet" -> "absent").
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => document.visibilityState === "visible" && router.refresh(), 60_000);
    return () => clearInterval(id);
  }, [router, live]);
  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title={owner ? t("titleOwner") : t("titleManager")}
          subtitle={t("subtitle")}
          actions={
            owner && tab !== "devices" ? <SiteSelect sites={sites} value={branchId} emptyLabel={needsBranch ? undefined : t("allBranches")} onChange={(id) => go({ branch: id === null ? null : String(id), employee: null })} /> : !owner ? (
              <Button variant="secondary" size="sm" className="relative rounded-full px-4" start={<CalendarClock className="size-4" aria-hidden />} onClick={mine.open} data-action="my-requests">
                {t("askLeaveMine")}
                {mine.unseen > 0 && <span className="absolute -end-0.5 -top-0.5 size-3 rounded-full bg-season" aria-hidden />}
              </Button>
            ) : undefined
          }
        />
        <nav className="mb-5 flex gap-1 overflow-x-auto rounded-full border border-line bg-surface p-1" aria-label={t("subtitle")}>
          {tabs.map((k) => (
            <Link
              key={k}
              href={href({ tab: k === "today" ? null : k, employee: null })}
              scroll={false}
              data-tab={k}
              aria-current={k === tab ? "page" : undefined}
              className={cn("relative flex min-h-11 flex-1 items-center justify-center rounded-full px-4 text-[14px] font-semibold whitespace-nowrap", k === tab ? "text-white" : "text-ink-2 hover:text-ink")}
            >
              {k === tab && <motion.span layoutId="hr-tab" transition={spring.thumb} className="absolute inset-0 rounded-full bg-season" />}
              <span className="relative flex items-center gap-2">
                {t(`tab_${k}`)}
                {k === "requests" && pending > 0 && <span className={cn("tabular grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-bold", k === tab ? "bg-white text-black" : "bg-season text-white")}>{pending}</span>}
              </span>
            </Link>
          ))}
        </nav>
      </div>
      {children}
      {mine.sheet}
    </>
  );
}
