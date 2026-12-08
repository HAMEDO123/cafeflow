import { and, asc, count, eq, isNull } from "drizzle-orm";
import { OrdersScreen } from "@/components/inventory/orders-screen";
import { db } from "@/db";
import { purchaseOrders, stockOrders, stockTransfers, storageLocations } from "@/db/schema";
import { requirePanel, type Panel } from "@/server/admin-auth";
import { listPurchaseOrders } from "@/server/purchase-orders";
import { itemCatalog, listSuppliers } from "@/server/stock-admin";
import { listStockOrders, reservedAtBakery } from "@/server/stock-orders";
import { bakeryStock, inventorySites, receiptsToConfirm, reorderList } from "@/server/stock-reports";

type Search = Promise<{ site?: string; tab?: string }>;
export type OrdersTabKey = "suggested" | "suppliers" | "bakery";

/**
 * Orders: what to order (suggested, by supplier), orders placed with suppliers, and orders from
 * the central bakery. Branch managers order; the owner follows every branch.
 */
export async function OrdersPage({ panel, searchParams }: { panel: Panel; searchParams: Search }) {
  const sp = await searchParams;
  const session = await requirePanel(panel);
  const locked = session.branchId !== null;
  const sites = await inventorySites();
  // The owner starts on every branch at once.
  const siteId = locked ? session.branchId : sp.site && sp.site !== "all" ? (sites.find((s) => String(s.id) === sp.site)?.id ?? null) : null;
  const site = sites.find((x) => x.id === siteId) ?? null;
  // Store branches order from the central bakery; the bakery itself doesn't.
  const bakeryOrders = site ? site.kind === "store" : !locked;
  const tabs: OrdersTabKey[] = bakeryOrders ? ["suggested", "suppliers", "bakery"] : ["suggested", "suppliers"];
  const tab: OrdersTabKey = (tabs as string[]).includes(sp.tab ?? "") ? (sp.tab as OrdersTabKey) : "suggested";
  const canOrder = panel === "manager" && siteId !== null;
  // Store branches (and the owner, across them) see receipts waiting for the manager.
  const needBakery = canOrder && bakeryOrders && (tab === "suggested" || tab === "bakery");

  const [openPurchases, openBakery, toConfirmCount, toConfirm, suppliers, reorder, purchases, stockOrderRows, central, asked, catalog, locations] = await Promise.all([
    db.select({ n: count() }).from(purchaseOrders).where(and(eq(purchaseOrders.status, "ordered"), siteId ? eq(purchaseOrders.branchId, siteId) : undefined)),
    bakeryOrders ? db.select({ n: count() }).from(stockOrders).where(and(eq(stockOrders.status, "open"), siteId ? eq(stockOrders.branchId, siteId) : undefined)) : Promise.resolve([{ n: 0 }]),
    // Shipments counted in by staff that the branch manager hasn't confirmed.
    db.select({ n: count() }).from(stockTransfers).where(and(eq(stockTransfers.status, "received"), isNull(stockTransfers.confirmedAt), siteId ? eq(stockTransfers.toBranchId, siteId) : undefined)),
    tab === "bakery" ? receiptsToConfirm(siteId) : Promise.resolve([]),
    listSuppliers(),
    tab === "suggested" ? reorderList(siteId) : Promise.resolve({ rows: [], onOrderCount: 0 }),
    tab === "suppliers" ? listPurchaseOrders({ branchId: siteId, limit: 60 }) : Promise.resolve([]),
    tab === "bakery" ? listStockOrders({ branchId: siteId, status: "all", limit: locked ? 30 : 40 }) : Promise.resolve([]),
    needBakery ? bakeryStock() : Promise.resolve({ bakery: null, rows: [] }),
    needBakery ? reservedAtBakery(db) : Promise.resolve(new Map<number, number>()),
    tab === "suppliers" && canOrder ? itemCatalog() : Promise.resolve([]),
    tab === "suppliers" && canOrder && siteId ? db.select().from(storageLocations).where(and(eq(storageLocations.active, true), eq(storageLocations.branchId, siteId))).orderBy(asc(storageLocations.sort)) : Promise.resolve([]),
  ]);

  const data = {
    tabs,
    openPurchases: openPurchases[0].n,
    openBakery: openBakery[0].n,
    toConfirmCount: toConfirmCount[0].n,
    toConfirm,
    // Names and the items each delivers only: a branch manager doesn't see supplier phones or totals here.
    suppliers: suppliers.map((x) => ({ id: x.id, name: x.name, items: x.items })),
    reorder: reorder.rows,
    onOrderCount: reorder.onOrderCount,
    purchases,
    stockOrders: stockOrderRows,
    bakeryRows: central.rows.map((r) => ({ ...r, asked: asked.get(r.itemId) ?? 0 })),
    catalog,
    locations,
  };
  return (
    <OrdersScreen
      sites={sites.map((s) => ({ id: s.id, nameAr: s.nameAr, nameEn: s.nameEn, kind: s.kind }))}
      siteId={siteId}
      tab={tab}
      locked={locked}
      canOrder={canOrder}
      data={JSON.parse(JSON.stringify(data))}
    />
  );
}
