"use client";

import { Boxes, Coffee, ConciergeBell, CreditCard, Croissant, Crown, Store, type LucideIcon } from "@/components/ui/icons";
import Link from "next/link";
import { LayoutGrid } from "@/components/ui/icons";
import { LocaleToggle, ThemeToggle } from "@/components/ui";
import { portalsDict } from "@/i18n/dictionaries/portals";
import { useT } from "@/i18n/client";
import type { Portal } from "@/lib/portals";
import { cn } from "@/lib/cn";

export const PORTAL_ICON: Record<Portal, LucideIcon> = { admin: Crown, manager: Store, pos: CreditCard, waiter: ConciergeBell, bar: Coffee, stock: Boxes, bakery: Croissant };
export const PORTAL_TONE: Record<Portal, string> = {
  admin: "bg-invert text-invert-ink",
  manager: "bg-info-soft text-info-ink",
  pos: "bg-action text-white",
  waiter: "bg-season text-white",
  bar: "bg-[#5b3a24] text-[#ffe9d2]",
  stock: "bg-tag-2 text-tag-2-ink",
  bakery: "bg-season-soft text-season-ink",
};

export function PortalIcon({ portal, className }: { portal: Portal; className?: string }) {
  const Icon = PORTAL_ICON[portal];
  return (
    <span className={cn("grid size-11 shrink-0 place-items-center rounded-[13px]", PORTAL_TONE[portal], className)}>
      <Icon className="size-[22px]" strokeWidth={2} aria-hidden />
    </span>
  );
}

/** Top of every sign-in: which portal this is, and the way back to the others. */
export function PortalHeader({ portal, children }: { portal: Portal; children?: React.ReactNode }) {
  const t = useT(portalsDict);
  return (
    <div className="mx-auto flex w-full max-w-md items-center gap-3 px-5 pt-[max(18px,env(safe-area-inset-top))]" data-portal={portal}>
      <PortalIcon portal={portal} />
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-[15px] font-bold">{t("portal", { name: t(`name_${portal}`) })}</p>
        <Link href="/" className="mt-0.5 inline-flex min-h-6 items-center gap-1 text-[12px] text-ink-3 hover:text-ink">
          <LayoutGrid className="size-3" aria-hidden />
          {t("allPortals")}
        </Link>
      </div>
      {children}
      <ThemeToggle />
      <LocaleToggle />
    </div>
  );
}
