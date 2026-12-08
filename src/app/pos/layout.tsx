import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./pos.css";

export const metadata: Metadata = { title: "POS" };

/** Cashier POS (landscape tablet + desktop). Owned by the POS agent. */
export default function PosLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-bg">{children}</div>;
}
