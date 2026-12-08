import { and, asc, eq } from "drizzle-orm";
import { FridgesScreen } from "@/components/inventory/fridges-screen";
import { db } from "@/db";
import { storageLocations } from "@/db/schema";
import { requirePanel, type Panel } from "@/server/admin-auth";
import { getDefaultBranch } from "@/server/menu";
import { itemCatalog } from "@/server/stock-admin";
import { fridgesView, inventorySites, tempHistory } from "@/server/stock-reports";

/** Fridges: cards with the last reading and range, alerts, contents by expiry, temperature log. */
export async function FridgesPage({ panel, searchParams }: { panel: Panel; searchParams: Promise<{ site?: string; loc?: string }> }) {
  const sp = await searchParams;
  const session = await requirePanel(panel);
  const managerSite = session.branchId;
  const [allSites, fallback] = await Promise.all([inventorySites(), getDefaultBranch()]);
  const sites = managerSite === null ? allSites : allSites.filter((s) => s.id === managerSite); // a branch manager sees their site only
  const site = sites.find((s) => String(s.id) === sp.site) ?? sites.find((s) => s.id === (managerSite ?? fallback.id)) ?? sites[0];
  const [cards, history, catalog, locations] = await Promise.all([fridgesView(site.id), tempHistory(site.id, 30), itemCatalog(), db
      .select()
      .from(storageLocations)
      .where(and(eq(storageLocations.active, true), managerSite === null ? undefined : eq(storageLocations.branchId, managerSite)))
      .orderBy(asc(storageLocations.sort))]);
  return (
    <FridgesScreen
      key={site.id}
      site={{ id: site.id, nameAr: site.nameAr, nameEn: site.nameEn, kind: site.kind }}
      sites={sites.map((s) => ({ id: s.id, nameAr: s.nameAr, nameEn: s.nameEn, kind: s.kind }))}
      initialLoc={sp.loc ? Number(sp.loc) : null}
      data={JSON.parse(JSON.stringify({ cards, history, catalog, locations }))}
    />
  );
}
