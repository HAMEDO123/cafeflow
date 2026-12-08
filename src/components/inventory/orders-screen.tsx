"use client";

import { motion } from "motion/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { BakeryOrder, type OrderWire } from "@/components/admin/bakery-order";
import type { BakeryStockItem } from "@/components/inventory/bakery-stock";
import { usePortal } from "@/components/portal/portal-context";
import { invDict } from "@/i18n/dictionaries/inventory";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { BakeryOrdersList, SuggestedOrders, SupplierOrders, type PurchaseOrderWire, type SuggestRow } from "./purchase-orders";
import { ReceiptsToConfirm, type ReceiptTransfer } from "./receipt-confirm";
import { SiteChips, useLiveRefresh, type CatalogItem, type SiteOption } from "./shared";
import { ReceiveModal, type LocationRow, type ReceiveFromOrder, type SupplierRow } from "./stock-modals";

type TabKey = "suggested" | "suppliers" | "bakery";
type Data = {
  tabs: TabKey[];
  openPurchases: number;
  openBakery: number;
  toConfirmCount: number;
  toConfirm: ReceiptTransfer[];
  suppliers: SupplierRow[];
  reorder: SuggestRow[];
  onOrderCount: number;
  purchases: PurchaseOrderWire[];
  stockOrders: OrderWire[];
  bakeryRows: BakeryStockItem[];
  catalog: CatalogItem[];
  locations: LocationRow[];
};

/** The Orders page: suggested orders, orders with suppliers, orders from the central bakery. */
export function OrdersScreen({ sites, siteId, tab, locked, canOrder, data }: { sites: SiteOption[]; siteId: number | null; tab: TabKey; locked: boolean; canOrder: boolean; data: Data }) {
  const t = useT(invDict);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const stream = useLiveRefresh(usePortal().stream);
  const [receiving, setReceiving] = useState<ReceiveFromOrder | null>(null);
  const go = (key: TabKey) => {
    const next = new URLSearchParams(params.toString());
    next.set("tab", key);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const labels: Record<TabKey, { label: string; badge: number }> = {
    suggested: { label: t("tabReorder"), badge: 0 },
    suppliers: { label: t("poFromSuppliers"), badge: data.openPurchases },
    bakery: { label: t("poFromBakery"), badge: data.openBakery + data.toConfirmCount },
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-[26px] leading-tight font-bold md:text-[28px]">{t("ordersTitle")}</h1>
        <p className="mt-0.5 flex items-center gap-1.5 text-[12px] text-ink-3">
          <span className={cn("size-2 rounded-full", stream === "open" ? "animate-pulse bg-[#3ddc84]" : "bg-warning")} aria-hidden />
          {canOrder ? t("ordersHint") : t("ordersHintOwner")}
        </p>
      </div>

      {!locked && <SiteChips sites={sites} value={siteId} allowAll />}

      <div className="flex gap-1 overflow-x-auto border-b border-line no-scrollbar" role="tablist" data-orders-tabs>
        {data.tabs.map((key) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => go(key)} className={cn("relative shrink-0 px-3.5 py-2.5 text-[14px] font-semibold", tab === key ? "text-ink" : "text-ink-4 hover:text-ink")} data-tab={key}>
            {labels[key].label}
            {labels[key].badge > 0 && <span className="ms-1.5 rounded-full bg-season-soft px-1.5 text-[11px] font-bold text-season-ink" data-tab-badge={key}>{labels[key].badge}</span>}
            {tab === key && <motion.span layoutId="orders-tab" transition={spring.thumb} className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-season" />}
          </button>
        ))}
      </div>

      {tab === "suggested" && <SuggestedOrders key={siteId ?? "all"} rows={data.reorder} onOrderCount={data.onOrderCount} suppliers={data.suppliers} bakeryRows={data.bakeryRows} canOrder={canOrder} onSeeOrders={() => go("suppliers")} />}
      {tab === "suppliers" && <SupplierOrders orders={data.purchases} canOrder={canOrder} showBranch={siteId === null} onReceive={setReceiving} suppliers={data.suppliers} catalog={data.catalog} />}
      {tab === "bakery" && <ReceiptsToConfirm rows={data.toConfirm} canConfirm={canOrder} showBranch={siteId === null} />}
      {tab === "bakery" && (canOrder ? <BakeryOrder rows={data.bakeryRows} orders={data.stockOrders} /> : <BakeryOrdersList orders={data.stockOrders} showBranch={siteId === null} />)}

      {receiving && <ReceiveModal open onClose={() => setReceiving(null)} siteId={siteId} sites={sites} catalog={data.catalog} suppliers={data.suppliers} locations={data.locations} fromOrder={receiving} />}
    </div>
  );
}
