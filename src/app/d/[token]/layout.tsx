import type { ReactNode } from "react";

/** Drive-thru guest area: one QR per branch. */
export default function DriveLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-bg">{children}</div>;
}
