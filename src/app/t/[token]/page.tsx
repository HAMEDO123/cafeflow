import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { findAnimationFiles } from "@/components/menu/animation-files";
import { CustomerApp } from "@/components/menu/customer-app";
import { isAppError } from "@/server/errors";
import { getMenu } from "@/server/menu";
import { getTableView } from "@/server/orders";
import { getSettings } from "@/server/settings";
import { readGuest } from "@/server/table-session";
import { onlinePayEnabled } from "@/server/online-pay";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "المنيو والطلب" };

/** Customer QR menu for one table: menu, cart, send order, live tracking, call waiter. */
export default async function TablePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const view = await getTableView(token, await readGuest(token)).catch((err) => {
    if (isAppError(err) && err.status === 404) notFound();
    throw err;
  });
  const [menu, settings, animations] = await Promise.all([getMenu({ branchId: view.branch.id }), getSettings(), findAnimationFiles()]);
  return (
    <CustomerApp
      mode="table"
      token={token}
      initialMenu={menu}
      initialView={JSON.parse(JSON.stringify(view))}
      branch={view.branch}
      taxRate={settings.taxRate}
      animations={animations}
      onlinePay={onlinePayEnabled()}
    />
  );
}
