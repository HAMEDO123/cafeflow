import { driveUrl, publicOrigin, qrSvg, tableUrl } from "@/components/admin/qr";
import { TablesManager } from "@/components/admin/tables-manager";
import { listTablesForAdmin, tablesOverview } from "@/server/admin-tables";
import { requireOwnerPage } from "@/server/admin-auth";
import { getDriveTill } from "@/server/shifts";

export const dynamic = "force-dynamic";

/** Every branch's own QR codes. The owner picks the branch: none is assumed. */
export default async function AdminTablesPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  await requireOwnerPage();
  const sp = await searchParams;
  const [overview, origin] = await Promise.all([tablesOverview(), publicOrigin()]);
  const branch = overview.find((b) => String(b.id) === sp.branch) ?? null;
  const rows = branch ? await listTablesForAdmin(branch.id) : [];
  const tables = await Promise.all(
    rows.map(async (r) => ({ id: r.id, label: r.label, token: r.token, active: r.active, url: tableUrl(origin, r.token), qr: await qrSvg(tableUrl(origin, r.token), 0) })),
  );
  const till = branch?.driveActive ? await getDriveTill(branch.id) : null;
  const drive = branch?.driveToken ? { token: branch.driveToken, qr: await qrSvg(driveUrl(origin, branch.driveToken), 0), till: till?.name ?? null } : null;
  const pickup = branch?.pickupToken ? { token: branch.pickupToken, qr: await qrSvg(`${origin}/p/${branch.pickupToken}`, 0) } : null;
  return <TablesManager key={branch?.id ?? 0} branch={branch} overview={overview} tables={tables} drive={drive} pickup={pickup} />;
}
