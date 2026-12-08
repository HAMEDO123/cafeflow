import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "المخبز" };

/** Central bakery portal (phone or tablet): production, dispatch, counts, waste, temperatures. */
export default function BakeryLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-bg">{children}</div>;
}
