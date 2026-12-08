import type { ReactNode } from "react";

/** Mounted again for every page: its parts rise into place one after the other. */
export default function Template({ children }: { children: ReactNode }) {
  return <div className="page-in">{children}</div>;
}
