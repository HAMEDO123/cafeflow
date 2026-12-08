import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Waiter" };

/** Waiter app (phone). Owned by the menu agent. */
export default function WaiterLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-bg">{children}</div>;
}
