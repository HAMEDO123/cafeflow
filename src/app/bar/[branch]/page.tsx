import type { Metadata } from "next";
import { BarPortal } from "@/panel/bar-portal";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Barista", robots: { index: false } };

/** The bar tablet's own link: /bar/<branch>. */
export default async function Page({ params }: { params: Promise<{ branch: string }> }) {
  return <BarPortal slug={(await params).branch} />;
}
