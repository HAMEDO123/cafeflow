import { notFound, redirect } from "next/navigation";
import { PinDevice } from "@/components/portal/pin-device";
import { WaiterApp } from "@/components/waiter/waiter-app";
import { WaiterLogin } from "@/components/waiter/waiter-login";
import { getSession } from "@/server/auth";
import { listOpenCalls } from "@/server/calls";
import { branchOfLink, deviceBranch } from "@/server/device-branch";
import { getBranch, listBranches } from "@/server/menu";
import { listOrders } from "@/server/orders";
import { listTablesWithStatus } from "@/server/tables";

/**
 * Waiter portal. /waiter/<branch> is a device's own link: that branch only, so people just type
 * their name and PIN. /waiter goes to the device's branch, or asks for one when it has none.
 */
export async function WaiterPortal({ slug }: { slug?: string }) {
  if (slug === undefined) {
    const mine = await deviceBranch();
    if (mine) redirect(`/waiter/${mine.slug}`);
  }
  const fixed = slug === undefined ? null : await branchOfLink(slug);
  if (slug !== undefined && !fixed) notFound();

  const session = await getSession("waiter");
  // Someone signed in for another branch isn't signed in here.
  if (!session || session.branchId === null || (fixed && session.branchId !== fixed.id)) {
    const sites = (fixed ? [fixed] : await listBranches()).map((b) => ({ id: b.id, nameAr: b.nameAr, nameEn: b.nameEn, kind: b.kind }));
    return (
      <>
        {fixed && <PinDevice slug={fixed.slug} />}
        <WaiterLogin sites={sites} fixed={fixed !== null} />
      </>
    );
  }
  const branch = await getBranch(session.branchId);
  const [tables, orders, calls] = await Promise.all([listTablesWithStatus(branch.id), listOrders({ branchId: branch.id, status: "open" }), listOpenCalls(branch.id)]);
  return (
    <>
      {fixed && <PinDevice slug={fixed.slug} />}
      <WaiterApp
        key={branch.id}
        session={{ name: session.name, role: session.role, branch: { id: branch.id, nameAr: branch.nameAr, nameEn: branch.nameEn } }}
        initial={JSON.parse(JSON.stringify({ tables, orders, calls }))}
      />
    </>
  );
}
