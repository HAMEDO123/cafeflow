import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "مدير الفرع" };

export default function ManagerRootLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-bg">{children}</div>;
}
