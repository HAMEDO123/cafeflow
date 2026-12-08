import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "المخزون" };

/** Staff inventory app (phone): counts, receiving, waste, temperatures, production. */
export default function StockLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-bg">{children}</div>;
}
