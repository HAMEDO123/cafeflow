import { and, asc, eq } from "drizzle-orm";
import { CountsReport } from "@/components/inventory/counts-report";
import { CountsScreen } from "@/components/inventory/counts-screen";
import { db } from "@/db";
import { storageLocations } from "@/db/schema";
import { requirePanel, type Panel } from "@/server/admin-auth";
import { listCountRequests } from "@/server/count-requests";
import { countSummaryByBranch, inventorySites, listCounts } from "@/server/stock-reports";

/** Dates → strings for the client components. */
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

/**
 * Counts. A branch manager approves or rejects their branch's submitted counts (with the owner's
 * open requests on top). The owner gets a read-only report: results per branch, every count with
 * its lines, and count requests they send to a branch manager.
 */
export async function CountsPage({ panel, searchParams }: { panel: Panel; searchParams: Promise<{ branch?: string }> }) {
  const session = await requirePanel(panel);
  if (session.branchId !== null) {
    const branchId = session.branchId;
    const [pending, history, requests] = await Promise.all([listCounts({ branchId, status: "submitted" }), listCounts({ branchId, limit: 20 }), listCountRequests({ branchId, openOnly: true })]);
    return <CountsScreen data={plain({ pending, history: history.filter((c) => c.status !== "submitted"), requests })} />;
  }

  const sp = await searchParams;
  const [allSites, locations, summary, requests] = await Promise.all([
    inventorySites(),
    db.select().from(storageLocations).where(and(eq(storageLocations.active, true))).orderBy(asc(storageLocations.sort), asc(storageLocations.id)),
    countSummaryByBranch(30),
    listCountRequests({ branchId: null }),
  ]);
  const branchId = allSites.find((s) => String(s.id) === sp.branch)?.id ?? null;
  const counts = await listCounts({ branchId, limit: 100 });
  const sites = allSites.map((s) => ({ id: s.id, nameAr: s.nameAr, nameEn: s.nameEn, locations: locations.filter((l) => l.branchId === s.id).map((l) => ({ id: l.id, nameAr: l.nameAr, nameEn: l.nameEn })) }));
  return <CountsReport sites={sites} summary={plain(summary)} counts={plain(counts)} requests={plain(requests)} branchId={branchId} />;
}
