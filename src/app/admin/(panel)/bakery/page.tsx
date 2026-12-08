import { BakeryScreen } from "@/components/inventory/bakery-screen";
import { itemCatalog, listPreps } from "@/server/stock-admin";
import { bakeryStock, dispatchPlan, inventoryItems, inventorySites, listProductionRuns, listTransfers, missingProductionRecipes } from "@/server/stock-reports";
import { listStockOrders } from "@/server/stock-orders";
import { listLocations } from "@/server/stock-ops";
import { requireOwnerPage } from "@/server/admin-auth";

export const dynamic = "force-dynamic";

/** Central bakery: production runs, the daily dispatch plan per branch, outgoing transfers and finished goods missing a production recipe. */
export default async function BakeryPage() {
  await requireOwnerPage();
  const sites = await inventorySites();
  const bakery = sites.find((s) => s.kind === "kitchen");
  if (!bakery) return <p className="text-ink-3">—</p>;
  const [plan, runs, transfers, catalog, preps, locations, missing, stock] = await Promise.all([
    dispatchPlan(bakery.id),
    listProductionRuns(bakery.id, 30),
    listTransfers({ branchId: bakery.id, direction: "out", limit: 30 }),
    itemCatalog(),
    listPreps(),
    listLocations(bakery.id),
    missingProductionRecipes(bakery.id),
    inventoryItems(bakery.id),
  ]);
  const onHand = Object.fromEntries(stock.map((r) => [r.itemId, r.onHand]));
  const [central, orders] = await Promise.all([bakeryStock(), listStockOrders({ status: "all", limit: 30 })]);
  return (
    <BakeryScreen
      bakery={{ id: bakery.id, nameAr: bakery.nameAr, nameEn: bakery.nameEn, kind: bakery.kind }}
      data={JSON.parse(JSON.stringify({ plan, runs, transfers, catalog, preps, locations: locations.filter((l) => l.active), missing, onHand, orders, stock: central.rows }))}
    />
  );
}
