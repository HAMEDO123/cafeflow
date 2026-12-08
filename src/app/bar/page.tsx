import type { Metadata } from "next";
import { BarPortal } from "@/panel/bar-portal";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Barista", robots: { index: false } };

export default function Page() {
  return <BarPortal />;
}
