import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TestCheckout } from "@/components/menu/test-checkout";
import { onlinePayEnabled, onlinePaymentView } from "@/server/online-pay";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "الدفع" };

/** The pretend payment company's page (test mode): stands in for the real card / Apple Pay page. */
export default async function TestPayPage({ params }: { params: Promise<{ id: string }> }) {
  if (!onlinePayEnabled() || (process.env.ONLINE_PAY_PROVIDER ?? "").trim().toLowerCase() !== "test") notFound();
  const view = await onlinePaymentView((await params).id).catch(() => null);
  if (!view) notFound();
  return <TestCheckout view={view} />;
}
