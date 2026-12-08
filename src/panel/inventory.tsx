import { InventoryScreen } from "@/components/inventory/inventory-screen";
import { db } from "@/db";
import { stockItemSites, storageLocations } from "@/db/schema";
import { and, asc, eq } from "drizzle-orm";
import { requirePanel, type Panel } from "@/server/admin-auth";
import { getDefaultBranch } from "@/server/menu";
import { itemCatalog, itemDefaults, listStockItems, listSuppliers, locationsAdmin } from "@/server/stock-admin";
import { inventoryItems, inventoryKpis, inventorySites, listMovements, listTransfers, stockAlerts } from "@/server/stock-reports";
import { redirect } from "next/navigation";

type Search = Promise<{ site?: string; tab?: string; type?: string; item?: string; day?: string; src?: string }>;
const TABS = ["items", "moves", "transfers", "locations", "setup"] as const;
const MOVE_TYPES = ["all", "sale", "receive", "transfer_out", "transfer_in", "waste", "count_adjust", "production_in"] as const;

/** Inventory: site chips, KPIs, items vs par, item drawer, movements, transfers, storage locations, items & par setup. Ordering is on the Orders page. */
export async function InventoryPage({ panel, searchParams }: { panel: Panel; searchParams: Search }) {
  const sp = await searchParams;
  const session = await requirePanel(panel);
  // Suggested orders and orders moved to their own page: old links land there.
  if (sp.tab === "reorder" || sp.tab === "orders") redirect(`/${panel}/orders?tab=${sp.tab === "reorder" ? "suggested" : sp.src === "bakery" ? "bakery" : "suppliers"}${sp.site ? `&site=${encodeURIComponent(sp.site)}` : ""}`);
  // A branch manager stays on their own site and doesn't get the shared items setup.
  const locked = session.branchId !== null;
  const [sites, fallback] = await Promise.all([inventorySites(), getDefaultBranch()]);
  const siteId = locked ? session.branchId : sp.site === "all" ? null : (sites.find((s) => String(s.id) === sp.site)?.id ?? fallback.id);
  const tabs: readonly string[] = locked ? TABS.filter((x) => x !== "setup") : TABS;
  const tab = tabs.includes(sp.tab ?? "") ? (sp.tab as (typeof TABS)[number]) : "items";
  const moveType = (MOVE_TYPES as readonly string[]).includes(sp.type ?? "") ? (sp.type as (typeof MOVE_TYPES)[number]) : "all";
  const moveDay = /^\d{4}-\d{2}-\d{2}$/.test(sp.day ?? "") ? sp.day! : null;

  const items = await inventoryItems(siteId);
  const [kpis, alerts, catalog, suppliers, moves, stockItemsAll] = await Promise.all([
    inventoryKpis(siteId, items),
    stockAlerts(siteId),
    itemCatalog(),
    listSuppliers(),
    tab === "moves" ? listMovements({ branchId: siteId, type: moveType, limit: 200, day: moveDay ?? undefined }) : Promise.resolve([]),
    tab === "setup" ? listStockItems() : Promise.resolve([]),
  ]);
  const locations = await db
    .select()
    .from(storageLocations)
    .where(and(eq(storageLocations.active, true), locked && siteId ? eq(storageLocations.branchId, siteId) : undefined))
    .orderBy(asc(storageLocations.branchId), asc(storageLocations.sort));
  const siteRows = tab === "setup" && siteId ? await db.select().from(stockItemSites).where(eq(stockItemSites.branchId, siteId)) : [];
  const [siteLocations, defaults, transfers] = await Promise.all([
    tab === "locations" && siteId ? locationsAdmin(siteId) : Promise.resolve([]),
    tab === "locations" && siteId ? itemDefaults(siteId) : Promise.resolve([]),
    tab === "transfers" ? listTransfers({ branchId: siteId, limit: 60 }) : Promise.resolve([]),
  ]);

  return (
    <InventoryScreen
      sites={sites.map((s) => ({ id: s.id, nameAr: s.nameAr, nameEn: s.nameEn, kind: s.kind, autoHide: locked && s.id !== siteId ? false : s.stockAutoHide }))}
      siteId={siteId}
      tab={tab}
      moveType={moveType}
      moveDay={moveDay}
      openItem={sp.item ? Number(sp.item) : null}
      locked={locked}
      data={JSON.parse(JSON.stringify({ items, kpis, alerts, catalog, suppliers: locked ? suppliers.map((x) => ({ ...x, phone: null, notes: null, receipts: 0, totalFils: 0, lastReceiptAt: null })) : suppliers, moves, stockItemsAll, locations, siteRows, siteLocations, defaults, transfers }))}
    />
  );
}
