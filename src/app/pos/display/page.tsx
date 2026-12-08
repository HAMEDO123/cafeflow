import type { Metadata } from "next";
import { CustomerDisplay } from "@/components/pos/customer-display";
import { deviceBranch } from "@/server/device-branch";
import { getBranchBySlug, getMenu } from "@/server/menu";
import { getSettings } from "@/server/settings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "CafeFlow", robots: { index: false } };

/**
 * /pos/display: the customer screen, opened from the till (More → Customer screen) on the same
 * device. It mirrors that till through the browser (no sign-in, nothing from the server but the
 * menu pictures shown while no order is being rung up).
 */
export default async function CustomerDisplayPage() {
  const branch = (await deviceBranch()) ?? (await getBranchBySlug((await getSettings()).defaultBranch).catch(() => null));
  const menu = branch ? await getMenu({ branchId: branch.id }).catch(() => null) : null;
  const products = (menu?.categories ?? []).flatMap((c) => c.products).filter((p) => p.image);
  const featured = products.filter((p) => p.featured);
  const slides = (featured.length >= 3 ? featured : products).slice(0, 12).map((p) => ({ image: p.image!, nameAr: p.nameAr, nameEn: p.nameEn, price: p.price }));
  return <CustomerDisplay slides={slides} branchAr={branch?.nameAr ?? ""} branchEn={branch?.nameEn ?? ""} />;
}
