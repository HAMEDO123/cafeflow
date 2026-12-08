import type { ReactNode } from "react";

/** Browse-only customer menu. Owned by the menu agent. */
export default function MenuLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-bg">{children}</div>;
}
