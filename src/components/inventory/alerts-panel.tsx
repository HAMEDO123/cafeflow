import { PackageCheck, AlertTriangle, CalendarClock, ClipboardCheck, PackageX, Thermometer, TrendingDown, Truck } from "@/components/ui/icons";
import Link from "next/link";
import type { ReactNode } from "react";
import { invDict } from "@/i18n/dictionaries/inventory";
import { pick, type Locale } from "@/i18n/config";
import type { Translator } from "@/i18n/define";
import { cn } from "@/lib/cn";
import type { StockAlerts } from "@/server/stock-reports";
import { fmtQty } from "./format";
import { LiveRefresh } from "./live-refresh";

type T = Translator<keyof (typeof invDict)["ar"]>;

/** Dashboard panel: everything in stock that needs attention, each row linking to its screen. */
export function StockAlertsPanel({ alerts, t, locale, allSites, base, panel }: { alerts: StockAlerts; t: T; locale: Locale; allSites: boolean; base: string; panel: "admin" | "manager" }) {
  const site = (r: { branchAr?: string; branchEn?: string }) => (allSites && r.branchAr ? ` · ${pick({ bAr: r.branchAr, bEn: r.branchEn ?? "" }, "b", locale)}` : "");
  const expired = alerts.expiring.filter((e) => e.expired);
  const soon = alerts.expiring.filter((e) => !e.expired);
  type Row = { key: string; icon: ReactNode; label: string; count: number; detail: string; href: string; tone: "danger" | "warning" | "info" | "season" };
  const all: Row[] = [
    { key: "temp", icon: <Thermometer className="size-4" />, label: t("aTemp"), count: alerts.temps.length, detail: alerts.temps.map((a) => `${pick(a, "name", locale)} \u2066${a.temp.toFixed(1)}°\u2069${site(a)}`).join(" · "), href: `${base}/fridges`, tone: "danger" },
    { key: "out", icon: <PackageX className="size-4" />, label: t("aOut"), count: alerts.out.length, detail: [alerts.out.map((o) => `${pick(o, "name", locale)}${site(o)}`).join(" · "), alerts.hiddenProducts.length ? `${t("hiddenProducts")}: ${[...new Set(alerts.hiddenProducts.map((h) => pick(h, "name", locale)))].slice(0, 4).join(" · ")}` : ""].filter(Boolean).join(" — "), href: `${base}/inventory`, tone: "danger" },
    { key: "expired", icon: <AlertTriangle className="size-4" />, label: t("aExpired"), count: expired.length, detail: expired.map((e) => `${pick(e, "name", locale)} (${fmtQty(e.qty, e.baseUnit as "g", t)})${site(e)}`).join(" · "), href: `${base}/fridges`, tone: "danger" },
    { key: "soon", icon: <CalendarClock className="size-4" />, label: t("aExpiring"), count: soon.length, detail: [...new Set(soon.map((e) => pick(e, "name", locale)))].slice(0, 5).join(" · "), href: `${base}/fridges`, tone: "warning" },
    { key: "missing", icon: <Thermometer className="size-4" />, label: t("aMissing"), count: alerts.missingReadings.length, detail: alerts.missingReadings.map((m) => `${pick(m, "name", locale)}${site(m)}`).join(" · "), href: `${base}/fridges`, tone: "warning" },
    { key: "par", icon: <TrendingDown className="size-4" />, label: t("aUnderPar"), count: alerts.underPar.length, detail: alerts.underPar.slice(0, 5).map((u) => `${pick(u, "name", locale)}${site(u)}`).join(" · "), href: `${base}/orders`, tone: "warning" },
    { key: "transfers", icon: <Truck className="size-4 rtl:-scale-x-100" />, label: t("aTransfers"), count: alerts.transfersWaiting.length, detail: alerts.transfersWaiting.map((x) => `${pick({ fAr: x.fromAr, fEn: x.fromEn }, "f", locale)} → ${pick({ tAr: x.toAr, tEn: x.toEn }, "t", locale)}`).join(" · "), href: `${base}/inventory?tab=transfers&site=all`, tone: "info" },
    { key: "receipts", icon: <PackageCheck className="size-4" />, label: t("aReceipts"), count: alerts.receiptsToConfirm.length, detail: alerts.receiptsToConfirm.map((x) => `${pick({ fAr: x.fromAr, fEn: x.fromEn }, "f", locale)} → ${pick({ tAr: x.toAr, tEn: x.toEn }, "t", locale)}${x.short ? ` (${x.short}≠)` : ""}`).join(" · "), href: `${base}/orders?tab=bakery`, tone: "season" },
    { key: "counts", icon: <ClipboardCheck className="size-4" />, label: t("aCounts"), count: alerts.countsWaiting.length, detail: alerts.countsWaiting.map((c) => `${pick({ lAr: c.locationAr, lEn: c.locationEn }, "l", locale)}${allSites ? ` · ${pick({ bAr: c.branchAr, bEn: c.branchEn }, "b", locale)}` : ""}`).join(" · "), href: `${base}/counts`, tone: "season" },
  ];
  const rows = all.filter((r) => r.count > 0 && (panel === "manager" || r.key !== "counts"));
  const tone = { danger: "bg-danger text-white", warning: "bg-warning text-white", info: "bg-info text-white", season: "bg-season text-white" } as const;
  return (
    <section className="rounded-tile border border-line bg-surface">
      <LiveRefresh types={["stock."]} />
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 md:px-5">
        <h2 className="text-base font-bold">{t("alertsTitle")}</h2>
        <Link href={`${base}/inventory`} className="text-[13px] font-semibold text-season-ink hover:underline">
          {t("openInventory")}
        </Link>
      </div>
      {rows.length === 0 ? (
        <p className="px-5 py-8 text-center text-ink-3">{t("alertsNone")}</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.key}>
              <Link href={r.href} className="flex min-h-14 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-control/50 md:px-5">
                <span className={cn("relative flex size-8 shrink-0 items-center justify-center rounded-[10px]", tone[r.tone])} aria-hidden>
                  {r.key === "temp" && <span className="inv-pulse absolute inset-0 rounded-[10px] bg-danger" />}
                  <span className="relative">{r.icon}</span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold">{r.label}</span>
                  <span className="block truncate text-[12px] text-ink-3">{r.detail}</span>
                </span>
                <span className="tabular shrink-0 rounded-full bg-control px-2.5 py-0.5 text-[13px] font-bold">{r.count}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
