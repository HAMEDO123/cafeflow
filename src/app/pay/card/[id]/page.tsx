import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requestOrigin } from "@/components/admin/qr";
import { CardCheckout } from "@/components/menu/card-checkout";
import { cardCheckout } from "@/server/online-pay";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "الدفع", robots: { index: false } };

/** The card page: HyperPay's own card form (the card goes straight to HyperPay, never to this server). */
export default async function CardPayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await cardCheckout(id);
  if (!data) notFound();
  const origin = await requestOrigin();
  return <CardCheckout view={data.view} scriptUrl={data.scriptUrl} brands={data.brands} live={data.live} doneUrl={`${origin}/pay/card/${id}/done`} />;
}
