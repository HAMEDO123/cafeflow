import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { findAnimationFiles } from "@/components/menu/animation-files";
import { CustomerApp } from "@/components/menu/customer-app";
import { pickupBranch, readDriveGuest } from "@/server/drive";
import { isAppError } from "@/server/errors";
import { getMenu } from "@/server/menu";
import { getPickupView } from "@/server/orders";
import { getSettings } from "@/server/settings";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "اطلب واستلم" };

/** Order ahead: the branch's menu, a cart, an order number, live tracking until it's ready at the counter. */
export default async function PickupPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const branch = await pickupBranch(token).catch((err) => {
    if (isAppError(err) && err.status === 404) notFound();
    throw err;
  });
  const view = await getPickupView(token, await readDriveGuest(branch.id));
  const [menu, settings, animations] = await Promise.all([getMenu({ branchId: branch.id }), getSettings(), findAnimationFiles()]);
  return <CustomerApp mode="pickup" token={token} initialMenu={menu} initialView={JSON.parse(JSON.stringify(view))} branch={view.branch} taxRate={settings.taxRate} animations={animations} />;
}
