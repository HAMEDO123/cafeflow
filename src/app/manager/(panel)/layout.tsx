import type { ReactNode } from "react";
import { PanelLayout } from "@/panel/panel-layout";

export default function Layout({ children }: { children: ReactNode }) {
  return <PanelLayout panel="manager">{children}</PanelLayout>;
}
