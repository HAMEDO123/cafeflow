import type { ReactNode } from "react";

/** Customer QR area. Owned by the menu agent. */
export default function TableLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-bg">{children}</div>;
}
