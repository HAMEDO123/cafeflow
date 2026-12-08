import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { findAnimationFiles } from "@/components/menu/animation-files";
import { CustomerApp } from "@/components/menu/customer-app";
import { driveBranch, readDriveGuest } from "@/server/drive";
import { isAppError } from "@/server/errors";
import { getMenu } from "@/server/menu";
import { getDriveView } from "@/server/orders";
import { getSettings } from "@/server/settings";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "درايف ثرو" };

/** The branch's drive-thru QR: menu, cart, a number, live tracking. */
export default async function DrivePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const branch = await driveBranch(token).catch((err) => {
    if (isAppError(err) && err.status === 404) notFound();
    throw err;
  });
  const view = await getDriveView(token, await readDriveGuest(branch.id));
  const [menu, settings, animations] = await Promise.all([getMenu({ branchId: branch.id }), getSettings(), findAnimationFiles()]);
  return <CustomerApp mode="drive" token={token} initialMenu={menu} initialView={JSON.parse(JSON.stringify(view))} branch={view.branch} taxRate={settings.taxRate} animations={animations} />;
}
