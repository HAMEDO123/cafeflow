import { notFound, redirect } from "next/navigation";
import { PinDevice } from "@/components/portal/pin-device";
import { LoginScreen } from "@/components/pos/login-screen";
import { OfflineSync } from "@/components/pos/offline-sync";
import { PosApp } from "@/components/pos/pos-app";
import type { WireShift } from "@/components/pos/lib/types";
import { getSession } from "@/server/auth";
import { branchOfLink, deviceBranch } from "@/server/device-branch";
import { getBranch, getMenu, listBranches } from "@/server/menu";
import { getSettings } from "@/server/settings";
import { getDriveTill, getOpenShift } from "@/server/shifts";

/**
 * Cashier portal. /pos/<branch> is a till's own link: that branch only, so people just type their
 * name and PIN. /pos goes to the device's branch, or asks for one when the device has none.
 */
export async function PosPortal({ slug }: { slug?: string }) {
  if (slug === undefined) {
    const mine = await deviceBranch();
    if (mine) redirect(`/pos/${mine.slug}`);
  }
  const fixed = slug === undefined ? null : await branchOfLink(slug);
  if (slug !== undefined && !fixed) notFound();

  const session = await getSession("pos");
  // Someone signed in for another branch isn't signed in here.
  if (!session || session.branchId === null || (fixed && session.branchId !== fixed.id)) {
    const sites = (fixed ? [fixed] : await listBranches()).map((b) => ({ id: b.id, nameAr: b.nameAr, nameEn: b.nameEn, kind: b.kind }));
    return (
      <>
        {fixed && <PinDevice slug={fixed.slug} />}
        <LoginScreen sites={sites} fixed={fixed !== null} />
        {/* Sales kept offline still upload after the cashier signed out. */}
        <OfflineSync pill />
      </>
    );
  }

  const branchId = session.branchId;
  const [branch, menu, settings, shift, till] = await Promise.all([getBranch(branchId), getMenu({ branchId }), getSettings(), getOpenShift(session.staffId), getDriveTill(branchId)]);
  // Keep the client payload lean: the POS doesn't need descriptions.
  const categories = menu.categories.map((c) => ({ ...c, products: c.products.map((p) => ({ ...p, descAr: null, descEn: null })) }));

  return (
    <>
      {fixed && <PinDevice slug={fixed.slug} />}
      <OfflineSync />
      <PosApp
        key={branch.id}
        session={{ staffId: session.staffId, name: session.name, role: session.role, branchId }}
        branch={{ id: branch.id, slug: branch.slug, nameAr: branch.nameAr, nameEn: branch.nameEn, drive: branch.driveActive ? { open: branch.driveOpen, token: branch.driveToken, till: till && { staffId: till.staffId, name: till.name } } : null }}
        categories={categories}
        settings={{
          taxRate: settings.taxRate,
          header: settings.receiptHeader,
          footer: settings.receiptFooter,
          whatsapp: settings.whatsapp,
          deliveryApps: (["talabat", "careem"] as const).filter((a) => settings.deliveryApps[a].enabled),
        }}
        initialShift={shift ? (JSON.parse(JSON.stringify(shift)) as WireShift) : null}
      />
    </>
  );
}
