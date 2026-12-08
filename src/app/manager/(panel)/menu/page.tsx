import { BranchMenu } from "@/components/admin/branch-menu";
import { PageHeader } from "@/components/admin/ui";
import { LiveRefresh } from "@/components/inventory/live-refresh";
import { adminDict } from "@/i18n/dictionaries/admin";
import { pick } from "@/i18n/config";
import { getLocaleInfo, getT } from "@/i18n/server";
import { requirePanel } from "@/server/admin-auth";
import { getMenu, listBranches } from "@/server/menu";

export const dynamic = "force-dynamic";

/** A branch manager's menu: items on or off at their branch, and offers that run there. */
export default async function BranchMenuPage() {
  const session = await requirePanel("manager");
  const branchId = session.branchId!;
  const [t, { locale }, menu, branches] = await Promise.all([getT(adminDict), getLocaleInfo(), getMenu({ branchId, includeUnavailable: true }), listBranches()]);
  const branch = branches.find((b) => b.id === branchId);
  const branchName = branch ? pick(branch, "name", locale) : "";
  return (
    <>
      <LiveRefresh types={["menu.updated"]} every={600} />
      <PageHeader title={t("bmTitle")} subtitle={t("bmHint", { branch: branchName })} />
      <BranchMenu key={branchId} categories={JSON.parse(JSON.stringify(menu.categories))} branchId={branchId} branchName={branchName} />
    </>
  );
}
