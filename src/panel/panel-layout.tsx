import type { ReactNode } from "react";
import { AdminShell } from "@/components/admin/admin-shell";
import { pick } from "@/i18n/config";
import { getLocale } from "@/i18n/server";
import { requirePanel, type Panel } from "@/server/admin-auth";
import { actorFromSession } from "@/server/auth";
import { pendingRequests } from "@/server/hr-requests";
import { getBranch, listBranches } from "@/server/menu";

/** Chrome of the two panels. The owner sees every branch; a manager sees their branch's pages only. */
export async function PanelLayout({ panel, children }: { panel: Panel; children: ReactNode }) {
  const session = await requirePanel(panel);
  const branch = session.branchId === null ? null : pick(await getBranch(session.branchId), "name", await getLocale());
  return (
    <AdminShell panel={panel} branchId={session.branchId} branches={session.branchId === null ? (await listBranches()).map((b) => ({ id: b.id, nameAr: b.nameAr, nameEn: b.nameEn })) : []} name={session.name} branch={branch} requests={await pendingRequests(actorFromSession(session))}>
      {children}
    </AdminShell>
  );
}
