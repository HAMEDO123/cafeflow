"use client";

import { BarChart3, Boxes, ShoppingCart, ChefHat, Star, ClipboardCheck, Coffee, Croissant, ExternalLink, Fingerprint, LayoutDashboard, LogOut, Menu as MenuIcon, QrCode, Refrigerator, Search, Settings, Truck, Users, X, type LucideIcon } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CommandMenu, type CommandBranch } from "@/components/admin/command";
import { PortalProvider, usePortal } from "@/components/portal/portal-context";
import { LocaleToggle, ThemeToggle, useToast } from "@/components/ui";
import { adminDict } from "@/i18n/dictionaries/admin";
import { commonDict } from "@/i18n/dictionaries/common";
import { hrDict } from "@/i18n/dictionaries/hr";
import { useLocale, useT } from "@/i18n/client";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { useBranch } from "@/lib/use-branch";
import { useEventStream } from "@/lib/use-event-stream";
import { pick } from "@/i18n/config";

type Panel = "admin" | "manager";
type NavGroup = "grpOverview" | "grpMenu" | "grpStock" | "grpTeam" | "grpPeople" | "grpBranch";
type NavKey = Extract<keyof (typeof adminDict)["ar"], `nav${string}`>;

/** Menu of each panel, grouped. Paths are relative to the panel (/admin or /manager). */
const NAV: Record<Panel, { group: NavGroup; items: { path: string; key: NavKey; icon: LucideIcon }[] }[]> = {
  admin: [
    {
      group: "grpOverview",
      items: [
        { path: "", key: "navDashboard", icon: LayoutDashboard },
        { path: "/reports", key: "navReports", icon: BarChart3 },
        { path: "/feedback", key: "navFeedback", icon: Star },
      ],
    },
    {
      group: "grpMenu",
      items: [
        { path: "/menu", key: "navMenu", icon: Coffee },
        { path: "/recipes", key: "navRecipes", icon: ChefHat },
        { path: "/tables", key: "navTables", icon: QrCode },
      ],
    },
    {
      group: "grpStock",
      items: [
        { path: "/inventory", key: "navInventory", icon: Boxes },
        { path: "/orders", key: "navOrders", icon: ShoppingCart },
        { path: "/counts", key: "navCountsOwner", icon: ClipboardCheck },
        { path: "/fridges", key: "navFridges", icon: Refrigerator },
        { path: "/bakery", key: "navBakery", icon: Croissant },
        { path: "/suppliers", key: "navSuppliers", icon: Truck },
      ],
    },
    {
      group: "grpTeam",
      items: [
        { path: "/hr", key: "navHr", icon: Fingerprint },
        { path: "/staff", key: "navStaff", icon: Users },
        { path: "/settings", key: "navSettings", icon: Settings },
      ],
    },
  ],
  manager: [
    {
      group: "grpBranch",
      items: [
        { path: "", key: "navDashboard", icon: LayoutDashboard },
        { path: "/reports", key: "navReports", icon: BarChart3 },
        { path: "/feedback", key: "navFeedback", icon: Star },
        { path: "/menu", key: "navMenu", icon: Coffee },
      ],
    },
    {
      group: "grpStock",
      items: [
        { path: "/inventory", key: "navInventory", icon: Boxes },
        { path: "/orders", key: "navOrders", icon: ShoppingCart },
        { path: "/counts", key: "navCounts", icon: ClipboardCheck },
        { path: "/fridges", key: "navFridges", icon: Refrigerator },
      ],
    },
    { group: "grpPeople", items: [{ path: "/attendance", key: "navAttendance", icon: Fingerprint }] },
  ],
};

/** Admin chrome: sidebar on desktop, top bar + drawer on phones. Hidden when printing. */
export function AdminShell({ panel, branchId = null, branches = [], name, branch = null, requests = 0, children }: { panel: Panel; branchId?: number | null; /** the owner's, for questions in the command menu */ branches?: CommandBranch[]; name: string; /** set for a branch manager */ branch?: string | null; /** leave requests waiting for this person */ requests?: number; children: ReactNode }) {
  const t = useT(adminDict);
  useBranch(panel, branchId);
  const waiting = useWaitingRequests(panel, requests);
  useLowRatingAlerts(panel, branches);
  const [asking, setAsking] = useState(false);
  const askOpen = useCallback(() => setAsking(true), []);
  const askClose = useCallback(() => setAsking(false), []);
  const pages = NAV[panel].flatMap((g) => g.items.map((i) => ({ href: `/${panel}${i.path}`, label: t(i.key), icon: i.icon, group: t(g.group) })));
  const pathname = usePathname();
  const { dir } = useLocale();
  const [open, setOpen] = useState(false);

  useEffect(() => setOpen(false), [pathname]);

  return (
    <PortalProvider portal={panel}>
    <div className="min-h-dvh overflow-x-clip md:flex">
      {/* desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-e border-line bg-sheet md:flex print:hidden">
        <SidebarContent name={name} branch={branch} requests={waiting} onAsk={askOpen} themeToggle />
      </aside>

      {/* phone top bar */}
      <div className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-bg/95 px-4 backdrop-blur md:hidden print:hidden">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t("openNav")}
          aria-expanded={open}
          className="relative -ms-2 flex size-11 items-center justify-center rounded-control text-ink hover:bg-control"
        >
          <MenuIcon className="size-6" aria-hidden />
          {waiting > 0 && <span className="absolute end-1.5 top-1.5 size-2.5 rounded-full bg-season" aria-hidden />}
        </button>
        <Brand />
        <button type="button" onClick={askOpen} aria-label={t("cmdOpen")} className="ms-auto grid size-11 place-items-center rounded-full text-ink-2 hover:bg-control hover:text-ink">
          <Search className="size-5" aria-hidden />
        </button>
        <ThemeToggle />
      </div>

      <AnimatePresence>
        {open && (
          <motion.div className="fixed inset-0 z-40 md:hidden print:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <button type="button" aria-label={t("closeNav")} onClick={() => setOpen(false)} className="absolute inset-0 bg-black/70" />
            <motion.aside
              role="dialog"
              aria-modal="true"
              aria-label={t("brandAdmin")}
              initial={{ x: dir === "rtl" ? "100%" : "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: dir === "rtl" ? "100%" : "-100%" }}
              transition={spring.sheet}
              className="absolute inset-y-0 start-0 flex w-[min(300px,85vw)] flex-col border-e border-line bg-sheet"
            >
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t("closeNav")}
                className="absolute end-3 top-3 flex size-11 items-center justify-center rounded-control text-ink-2 hover:bg-control"
              >
                <X className="size-5" aria-hidden />
              </button>
              <SidebarContent name={name} branch={branch} requests={waiting} />
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>

      <CommandMenu pages={pages} branches={branches} open={asking} onOpen={askOpen} onClose={askClose} />

      <main className="min-w-0 flex-1 px-4 py-6 md:px-8 md:py-8 print:p-0">
        <div className="mx-auto max-w-[1600px]">{children}</div>
      </main>
    </div>
    </PortalProvider>
  );
}

/**
 * Leave requests waiting for this person, on every page of the panel. Asked for once a minute (a
 * stream per tab would use up the browser's connections); a new one is announced.
 */
/** A guest gave 1-3 stars: tell the manager (and the owner) right away, with where it went wrong. */
function useLowRatingAlerts(panel: Panel, branches: CommandBranch[]) {
  const t = useT(adminDict);
  const toast = useToast();
  const { locale } = useLocale();
  useEventStream(`/api/stream?app=${panel}`, {
    onEvent: (e) => {
      if (e.type !== "feedback.created" || typeof e.rating !== "number" || e.rating > 3) return;
      const areas = Array.isArray(e.areas) ? (e.areas as string[]).map((a) => t(`fbArea_${a}` as "fbArea_bar")).join("، ") : "";
      const vars = { stars: String(e.rating), n: String(e.number ?? "") };
      const b = branches.find((x) => x.id === e.branchId);
      toast.error({ title: areas ? t("fbLowToast", { ...vars, areas }) : t("fbLowToastPlain", vars), description: b ? pick(b, "name", locale) : undefined, duration: 9000 });
    },
  });
}

function useWaitingRequests(panel: Panel, initial: number): number {
  const t = useT(hrDict);
  const toast = useToast();
  const [n, setN] = useState(initial);
  const last = useRef(initial);
  useEffect(() => {
    last.current = initial;
    setN(initial);
  }, [initial]);
  useEffect(() => {
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const r = await api<{ n: number }>("/api/hr/requests/pending", { app: panel }).catch(() => null);
      if (!r) return;
      if (r.n > last.current) toast.info(t("reqArrived"));
      last.current = r.n;
      setN(r.n);
    };
    const id = setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", check);
    };
  }, [panel, t, toast]);
  return n;
}

function Brand() {
  const t = useT(adminDict);
  const { base, portal } = usePortal();
  return (
    <Link href={base} className="flex items-center gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/cafeflow-icon-512.png" alt="" className="size-10 rounded-[10px] border border-line" />
      <span className="text-[15px] leading-tight font-bold">{t(portal === "manager" ? "brandManager" : "brandOwner")}</span>
    </Link>
  );
}

/** themeToggle: show the theme switch next to the brand (desktop sidebar; on phones it sits in the top bar). */
function SidebarContent({ name, branch, requests, onAsk, themeToggle = false }: { name: string; branch: string | null; requests: number; onAsk?: () => void; themeToggle?: boolean }) {
  const th = useT(hrDict);
  const t = useT(adminDict);
  const tc = useT(commonDict);
  const pathname = usePathname();
  const router = useRouter();
  const { base, portal } = usePortal();

  return (
    <>
      <div className="flex h-20 shrink-0 items-center justify-between gap-2 px-5 [@media(max-height:780px)]:h-14">
        <Brand />
        {themeToggle && <ThemeToggle />}
      </div>
      {onAsk && (
        <div className="shrink-0 px-3 pb-1">
          <button type="button" onClick={onAsk} data-action="command" className="btn-live flex h-9 w-full items-center gap-2.5 rounded-full border border-line bg-field px-3.5 text-[13px] text-ink-3 hover:border-line-strong hover:text-ink">
            <Search className="size-4" aria-hidden />
            <span className="flex-1 text-start">{t("cmdOpen")}</span>
            <kbd className="rounded border border-line-strong px-1 text-[10px]" dir="ltr">
              Ctrl K
            </kbd>
          </button>
        </div>
      )}
      {/* Every tab stays in view: rows are 40px and share whatever height is left when the screen is
          shorter. (Below 24px a row couldn't be tapped: only there does it scroll, without a bar.) */}
      <nav className="no-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-1" aria-label={t("brandAdmin")}>
        {NAV[portal === "manager" ? "manager" : "admin"].map((g) => (
          <div key={g.group} className="contents">
            <p className="shrink-0 px-3.5 pt-2 text-[11px] leading-4 font-bold text-ink-4 [@media(max-height:780px)]:pt-1">{t(g.group)}</p>
            {/* tapers from the reading side: thick under the name, a hairline at the end */}
            <span aria-hidden className="mx-3.5 mt-1 mb-1 block h-[3px] shrink-0 bg-season [@media(max-height:780px)]:my-0.5 [clip-path:polygon(0_0,100%_42%,100%_58%,0_100%)] rtl:-scale-x-100" />
            <ul className="contents">
              {g.items.map((item) => {
                const href = `${base}${item.path}`;
                const active = item.path === "" ? pathname === base : pathname === href || pathname.startsWith(`${href}/`);
                const Icon = item.icon;
                return (
                  <li key={href} className="min-h-6 shrink basis-10">
                    <Link
                      href={href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "relative flex h-full items-center gap-3 rounded-control px-3.5 text-[15px] leading-none font-semibold transition-colors",
                        active ? "text-ink" : "text-ink-2 hover:bg-control hover:text-ink",
                      )}
                    >
                      {active && (
                        <motion.span layoutId="admin-nav-active" transition={spring.thumb} className="absolute inset-0 rounded-control bg-control">
                          <span className="absolute inset-y-[25%] start-0 w-[3px] rounded-full bg-season" />
                        </motion.span>
                      )}
                      <Icon className={cn("relative size-5", active && "text-season-ink")} aria-hidden />
                      <span className="relative">{t(item.key)}</span>
                      {requests > 0 && (item.path === "/attendance" || item.path === "/hr") && (
                        <span data-badge="requests" title={th("reqPendingN", { n: requests })} className="tabular relative ms-auto grid h-5 min-w-5 place-items-center rounded-full bg-season px-1.5 text-[11px] font-bold text-white">
                          {requests}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        <a
          href="/menu?preview=1"
          target="_blank"
          rel="noreferrer"
          className="mt-1 flex min-h-6 shrink basis-10 items-center gap-3 rounded-control px-3.5 text-sm leading-none text-ink-3 hover:bg-control hover:text-ink"
        >
          <ExternalLink className="size-4" aria-hidden />
          {t("viewMenu")}
        </a>
      </nav>
      <div className="shrink-0 border-t border-line p-4 [@media(max-height:780px)]:px-4 [@media(max-height:780px)]:py-2">
        <p className="truncate text-xs text-ink-3">{t("signedInAs", { name })}</p>
        {branch !== null && <p className="mt-0.5 truncate text-xs font-semibold text-season-ink">{t("managerOf", { branch })}</p>}
        <div className="mt-2 flex items-center justify-between gap-2 [@media(max-height:780px)]:mt-0">
          <button
            type="button"
            onClick={async () => {
              await api("/api/auth/logout", { body: { app: portal } }).catch(() => null);
              router.replace(`${base}/login`);
              router.refresh();
            }}
            className="flex h-11 items-center gap-2 rounded-control px-2 text-sm font-semibold text-ink-2 hover:bg-control hover:text-ink [@media(max-height:780px)]:h-9"
          >
            <LogOut className="size-4 rtl:-scale-x-100" aria-hidden />
            {tc("logout")}
          </button>
          <LocaleToggle />
        </div>
      </div>
    </>
  );
}
