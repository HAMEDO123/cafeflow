import { StockApp } from "@/components/stock/stock-app";
import { StaffSignIn } from "@/components/ui/staff-sign-in";
import { getSession } from "@/server/auth";
import { db } from "@/db";
import { stockTransfers } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getBranch } from "@/server/menu";
import { itemCatalog, listPreps, listSuppliers } from "@/server/stock-admin";
import { listCountRequests } from "@/server/count-requests";
import { listLocations } from "@/server/stock-ops";
import { listStockOrders, openOrderPlan } from "@/server/stock-orders";
import { bakeryStock, fridgesView, inventoryItems, inventorySites, listProductionRuns, listTransfers } from "@/server/stock-reports";

/**
 * The stock portal (/stock: count, receive, waste, temperatures at a branch) and the bakery portal
 * (/bakery: production and dispatch on top).
 */
export async function StockPortal({ portal, focus = null }: { portal: "stock" | "bakery"; /** a shipment whose slip QR was scanned */ focus?: number | null }) {
  const session = await getSession(portal);
  if (!session || session.branchId === null) {
    const kind = portal === "bakery" ? "kitchen" : "store";
    const sites = (await inventorySites()).filter((s) => s.kind === kind).map((s) => ({ id: s.id, nameAr: s.nameAr, nameEn: s.nameEn, kind: s.kind }));
    return <StaffSignIn app={portal} sites={sites} />;
  }
  const branch = await getBranch(session.branchId);
  const [locations, cards, incoming, rows, catalog, suppliers, preps, runs, sites, plan, requests, centralBakery, branchOrders] = await Promise.all([
    listLocations(branch.id),
    fridgesView(branch.id),
    listTransfers({ branchId: branch.id, status: "sent", direction: "in" }),
    inventoryItems(branch.id),
    itemCatalog(),
    listSuppliers(),
    listPreps(),
    branch.kind === "kitchen" ? listProductionRuns(branch.id, 10) : Promise.resolve([]),
    inventorySites(),
    branch.kind === "kitchen" ? openOrderPlan() : Promise.resolve([]),
    listCountRequests({ branchId: branch.id, openOnly: true }),
    bakeryStock(),
    branch.kind === "kitchen" ? listStockOrders({ status: "all", limit: 30 }) : Promise.resolve([]),
  ]);
  // The scanned shipment: open here, or why it isn't.
  const [scanned] = focus ? await db.select({ status: stockTransfers.status, toBranchId: stockTransfers.toBranchId }).from(stockTransfers).where(eq(stockTransfers.id, focus)) : [];
  const focusState = !focus || !scanned ? null : scanned.toBranchId !== branch.id ? "other" : scanned.status === "sent" ? "open" : scanned.status;
  // Locations the owner asked to have counted that still have no count since the request.
  const requested = [...new Set(requests.flatMap((r) => r.locations.filter((l) => l.countId === null).map((l) => l.id)))];
  const siteItemIds = new Set(rows.map((r) => r.itemId));
  const categoryOf = new Map(catalog.map((c) => [c.id, c.category]));
  const trackOf = new Map(catalog.map((c) => [c.id, c.track]));
  // Transfers go to the store branches (branch -> branch, or the bakery's dispatch to a branch).
  const dests = sites.filter((s) => s.kind === "store" && s.id !== branch.id).map((s) => ({ id: s.id, nameAr: s.nameAr, nameEn: s.nameEn, kind: s.kind }));
  // Blind app: whoever receives counts what arrived without seeing what was sent, and stock
  // levels only go to the roles that send transfers / produce (they need them to pick batches).
  const seesStock = portal === "bakery";
  const incomingBlind = incoming.map((x) => ({ ...x, lines: x.lines.map((l) => ({ id: l.id, itemId: l.itemId, item: l.item })) }));
  const stock = cards.flatMap((c) => c.contents.filter((b) => b.qty > 0).map((b) => ({ batchId: b.batchId, itemId: b.itemId, nameAr: b.nameAr, nameEn: b.nameEn, baseUnit: b.baseUnit, category: categoryOf.get(b.itemId) ?? "other", qty: b.qty, expiresOn: b.expiresOn, locationId: c.id })));
  return (
    <StockApp
      key={branch.id}
      portal={portal}
      session={{ name: session.name }}
      focus={focus && focusState ? { id: focus, state: focusState } : null}
      site={{ id: branch.id, nameAr: branch.nameAr, nameEn: branch.nameEn, kind: branch.kind }}
      data={JSON.parse(
        JSON.stringify({
          locations: locations.filter((l) => l.active),
          fridges: cards.filter((c) => c.cold).map(({ id, nameAr, nameEn, tempMin, tempMax, last, state, alert }) => ({ id, nameAr, nameEn, tempMin, tempMax, last, state, alert })),
          incoming: incomingBlind,
          // Costs only go where deliveries are priced (the bakery).
          catalog: catalog.filter((c) => siteItemIds.has(c.id) && c.track).map((c) => ({ ...c, costMf: portal === "bakery" ? c.costMf : 0 })),
          suppliers: (portal === "bakery" ? suppliers : []).filter((s) => s.active).map((s) => ({ id: s.id, name: s.name, items: s.items })),
          preps: (portal === "bakery" ? preps : []).map((p) => ({ outputItemId: p.outputItemId, yieldQty: p.yieldQty, lines: p.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, nameAr: l.item.nameAr, nameEn: l.item.nameEn, baseUnit: l.item.baseUnit, track: trackOf.get(l.itemId) ?? true })) })),
          runs: runs.map(({ id, nameAr, nameEn, baseUnit, qty, createdAt, withoutRecipe }) => ({ id, nameAr, nameEn, baseUnit, qty, createdAt, withoutRecipe })),
          dests,
          stock: seesStock ? stock : [],
          // What the branch managers ordered and the bakery hasn't sent yet.
          plan,
          requested,
          onHand: seesStock ? Object.fromEntries(rows.map((r) => [r.itemId, r.onHand])) : {},
          // The bakery keeps its stock up to date; a branch sees it (only the bakery's, never its own counts).
          levels: centralBakery.rows,
          orders: branchOrders,
        }),
      )}
    />
  );
}
