"use client";

import { usePortal } from "@/components/portal/portal-context";
import { ChefHat, Truck } from "@/components/ui/icons";
import { motion } from "motion/react";
import Link from "next/link";
import { invDict } from "@/i18n/dictionaries/inventory";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { ammanToday, clock, fmtQty, timeAgo, type Unit } from "./format";
import type { OrderWire } from "@/components/admin/bakery-order";
import { useState } from "react";
import type { BakeryStockItem } from "./bakery-stock";
import { StockBrowser } from "./stock-browser";
import { useLiveRefresh, type CatalogItem, type SiteOption } from "./shared";

type PlanLine = { itemId: number; nameAr: string; nameEn: string; baseUnit: Unit; par: number; onHand: number; inTransit: number; need: number };
type Plan = { kitchen: { itemId: number; nameAr: string; nameEn: string; baseUnit: Unit; qty: number }[]; stores: { branchId: number; nameAr: string; nameEn: string; lines: PlanLine[] }[] };
type Run = { id: number; itemId: number; nameAr: string; nameEn: string; baseUnit: Unit; qty: number; expiresOn: string | null; createdAt: string; prepId: number | null; withoutRecipe: boolean };
type Missing = { itemId: number; nameAr: string; nameEn: string; baseUnit: Unit; onHand: number; freeRuns: number };
type Transfer = {
  id: number;
  status: "sent" | "received" | "cancelled";
  sentAt: string;
  receivedAt: string | null;
  note: string | null;
  to: { nameAr: string; nameEn: string };
  sender: { name: string } | null;
  receiver: { name: string } | null;
  lines: { id: number; itemId: number; qtySent: number; qtyReceived: number | null; item: { nameAr: string; nameEn: string; baseUnit: Unit } }[];
};
type Prep = { outputItemId: number; yieldQty: number; output: { nameAr: string; nameEn: string; baseUnit: Unit }; lines: { itemId: number; qty: number; item: { nameAr: string; nameEn: string; baseUnit: Unit } }[] };
type Data = { plan: Plan; runs: Run[]; transfers: Transfer[]; catalog: CatalogItem[]; preps: Prep[]; locations: { id: number; nameAr: string; nameEn: string }[]; missing: Missing[]; onHand: Record<number, number>; /** branch managers' orders */ orders: OrderWire[]; /** what the bakery has */ stock: BakeryStockItem[] };

export function BakeryScreen({ data }: { bakery: SiteOption; data: Data }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  useLiveRefresh(usePortal().stream, (e) => e.type.startsWith("stock."));
  const today = ammanToday();
  const todays = data.runs.filter((r) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Amman" }).format(new Date(r.createdAt)) === today);
  const transit = data.transfers.filter((x) => x.status === "sent");
  const openOrders = data.orders.filter((o) => o.status === "open");
  const short = data.stock.filter((r) => r.level !== "ok");
  const [tab, setTab] = useState<"stock" | "orders" | "shipments" | "production">("stock");
  const tabs = [
    { key: "stock" as const, label: t("bkTitle"), value: data.stock.length, sub: short.length ? `${t("bkLowOut")}: ${short.length}` : t("lvl_ok") },
    { key: "orders" as const, label: t("ordOpenAll"), value: openOrders.length, sub: [...new Set(openOrders.map((o) => pick({ nameAr: o.branchAr, nameEn: o.branchEn }, "name", locale)))].slice(0, 3).join(" · ") },
    { key: "shipments" as const, label: t("inTransit"), value: transit.length, sub: transit.map((x) => pick(x.to, "name", locale)).join(" · ") },
    { key: "production" as const, label: t("todaysRuns"), value: todays.length, sub: todays.slice(0, 2).map((r) => pick(r, "name", locale)).join(" · ") || t("noRuns") },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[26px] leading-tight font-bold md:text-[28px]">{t("bakeryTitle")}</h1>
          <p className="mt-0.5 text-[12px] text-ink-3">{t("bakeryHint")}</p>
        </div>
        <span className="rounded-full bg-control px-3 py-1.5 text-[12px] font-semibold text-ink-2">{t("ownerMonitorOnly")}</span>
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" role="tablist" aria-label={t("bakeryTitle")} data-bakery-tabs>
        {tabs.map((x) => (
          <button key={x.key} type="button" role="tab" aria-selected={tab === x.key} onClick={() => setTab(x.key)} data-tab={x.key} className={cn("flex flex-col items-start rounded-tile border px-4 py-3 text-start transition-colors", tab === x.key ? "border-ink bg-ink text-bg" : "border-line bg-surface hover:border-line-hover")}>
            <span className={cn("text-[13px] font-semibold", tab === x.key ? "opacity-80" : "text-ink-2")}>{x.label}</span>
            <span className="tabular mt-0.5 text-[24px] leading-tight font-bold">{x.value}</span>
            <span className={cn("w-full truncate text-[11.5px]", tab === x.key ? "opacity-70" : "text-ink-3")}>{x.sub || " "}</span>
          </button>
        ))}
      </div>

      {tab === "stock" && <StockBrowser rows={data.stock} />}
      {tab === "orders" && (
      <section className="flex flex-col gap-3" data-branch-orders>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 className="text-[18px] font-bold">{t("ordBranchOrders")}</h2>
          <p className="text-[12px] text-ink-4">{t("ordBranchOrdersHint")}</p>
        </div>
        {data.orders.length === 0 ? (
          <p className="rounded-tile border border-dashed border-line-2 py-8 text-center text-ink-3">{t("ordNone")}</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {data.orders.slice(0, 18).map((o) => (
              <div key={o.id} className={cn("rounded-tile border bg-sheet p-3.5", o.status === "open" ? "border-season-line" : "border-line")} data-order={o.id} data-status={o.status}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold">{pick({ nameAr: o.branchAr, nameEn: o.branchEn }, "name", locale)}</span>
                  <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-bold", o.status === "open" ? "bg-season-soft text-season-ink" : o.status === "sent" ? "bg-action-soft text-success-ink" : "bg-control text-ink-3")}>{t(o.status === "open" ? "ordWaiting" : o.status === "sent" ? "ordSentByBakery" : o.reply ? "rqDeclinedLabel" : "ordCancelled")}</span>
                </div>
                <p className="mt-1 text-[12px] text-ink-3">
                  {o.requestedByName ?? "—"} · {timeAgo(o.createdAt, t, locale)}
                </p>
                <ul className="mt-2 flex flex-col gap-0.5 text-[13px]">
                  {o.lines.map((l) => (
                    <li key={l.itemId} className="flex justify-between gap-2">
                      <span className="truncate">{pick(l, "name", locale)}</span>
                      <bdi className="font-semibold">{fmtQty(l.qty, l.baseUnit, t)}</bdi>
                    </li>
                  ))}
                </ul>
                {o.note && <p className="mt-2 text-[12px] text-ink-2">“{o.note}”</p>}
                {o.reply && <p className="mt-1 text-[12px] text-danger-ink">{t("rqBakerySaid", { reply: o.reply })}</p>}
              </div>
            ))}
          </div>
        )}
      </section>
      )}
      {tab === "shipments" && (
      <section className="overflow-hidden rounded-tile border border-line bg-sheet">
          <p className="border-b border-line px-4 py-3.5 text-[15px] font-bold">{t("outgoing")}</p>
          {data.transfers.length === 0 && <p className="px-4 py-8 text-center text-ink-3">—</p>}
          {data.transfers.map((x) => (
            <TransferRow key={x.id} x={x} />
          ))}
        </section>
      )}
      {tab === "production" && (
        <>
        <section className="overflow-hidden rounded-tile border border-line bg-sheet">
          <p className="border-b border-line px-4 py-3.5 text-[15px] font-bold">{t("todaysRuns")}</p>
          {data.runs.length === 0 && <p className="px-4 py-8 text-center text-ink-3">{t("noRuns")}</p>}
          {data.runs.slice(0, 12).map((r) => (
            <div key={r.id} className="flex items-center gap-3 border-b border-line px-4 py-2.5 text-[13px]">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-action text-[15px] font-bold text-white" aria-hidden>
                +
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{pick(r, "name", locale)}</span>
                <span className="block text-[11px] text-ink-4">
                  {r.expiresOn ? `${t("expiry")} ${r.expiresOn}` : ""}
                  {r.prepId ? ` · ${t("subRecipe")}` : ""}
                </span>
                {r.withoutRecipe && <span className="mt-0.5 inline-block rounded-full bg-warning-soft px-2 py-0.5 text-[10px] font-semibold text-warning">{t("withoutRecipeChip")}</span>}
              </span>
              <bdi className="font-bold">{fmtQty(r.qty, r.baseUnit, t)}</bdi>
              <span className="w-16 shrink-0 text-end text-[11px] text-ink-4">{clock(r.createdAt, locale)}</span>
            </div>
          ))}
        </section>
          <MissingRecipes rows={data.missing} />
        </>
      )}


    </div>
  );
}

function TransferRow({ x }: { x: Transfer }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const short = x.lines.filter((l) => l.qtyReceived != null && l.qtyReceived !== l.qtySent);
  return (
    <div className="flex items-center gap-3 border-b border-line px-4 py-3">
      <span className={cn("flex size-[34px] shrink-0 items-center justify-center rounded-[10px] text-white", x.status === "sent" ? "bg-info" : x.status === "received" ? "bg-action" : "bg-ink-4")} aria-hidden>
        <Truck className="size-4 rtl:-scale-x-100" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold">
          {t("to")} {pick(x.to, "name", locale)}
        </span>
        <span className="block truncate text-[12px] text-ink-4">
          {x.lines
            .slice(0, 3)
            .map((l) => `${fmtQty(l.qtySent, l.item.baseUnit, t)} ${pick(l.item, "name", locale)}`)
            .join(" · ")}
          {x.lines.length > 3 ? ` +${x.lines.length - 3}` : ""}
        </span>
        {short.length > 0 && (
          <span className="block truncate text-[12px] text-warning">
            {short.map((l) => `${pick(l.item, "name", locale)}: ${t((l.qtyReceived ?? 0) < l.qtySent ? "shortage" : "overage", { qty: fmtQty(Math.abs(l.qtySent - (l.qtyReceived ?? 0)), l.item.baseUnit, t) })}`).join(" · ")}
          </span>
        )}
      </span>
      <span className={cn("relative shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold", x.status === "sent" ? "bg-info-soft text-info-ink" : x.status === "received" ? "bg-action-soft text-success-ink" : "bg-control text-ink-3")}>
        {x.status === "sent" && <span className="inv-pulse absolute inset-0 rounded-full bg-info/25" aria-hidden />}
        <span className="relative">{x.status === "sent" ? t("inTransit") : x.status === "received" ? t("received") : t("cancelled")}</span>
      </span>
      <span className="hidden w-20 shrink-0 text-end text-[11px] text-ink-4 sm:block">{timeAgo(x.receivedAt ?? x.sentAt, t, locale)}</span>
    </div>
  );
}

function MissingRecipes({ rows }: { rows: Missing[] }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  return (
    <section className={cn("overflow-hidden rounded-tile border bg-sheet", rows.length ? "border-warning/40" : "border-line")} data-section="missing-recipes">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3.5">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[15px] font-bold">
            <ChefHat className="size-4 text-warning" aria-hidden />
            {t("missingRecipes")}
            <span className={cn("rounded-full px-2 py-0.5 text-[11px]", rows.length ? "bg-warning-soft text-warning" : "bg-action-soft text-success-ink")}>{rows.length}</span>
          </p>
          <p className="text-[12px] text-ink-4">{rows.length ? t("missingRecipesHint") : t("missingNone")}</p>
        </div>
      </div>
      {rows.map((r, i) => (
        <motion.div key={r.itemId} initial={{ opacity: 0, x: locale === "ar" ? 14 : -14 }} animate={{ opacity: 1, x: 0 }} transition={{ ...spring.sheet, delay: i * 0.05 }} className="flex items-center gap-3 border-b border-line px-4 py-3" data-missing-item={r.itemId}>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-semibold">{pick(r, "name", locale)}</span>
            <span className="block truncate text-[12px] text-ink-4">
              <bdi>{t("atBakery", { qty: fmtQty(r.onHand, r.baseUnit, t) })}</bdi>
              {r.freeRuns > 0 && <span className="text-warning"> · {t("freeRuns", { n: r.freeRuns })}</span>}
            </span>
          </span>
          <Link href={`/admin/recipes?tab=preps&prep=${r.itemId}`} className="flex h-9 shrink-0 items-center rounded-full border border-line-strong bg-field-2 px-3.5 text-[12px] font-semibold hover:border-line-hover">
            {t("addRecipe")}
          </Link>
        </motion.div>
      ))}
    </section>
  );
}
