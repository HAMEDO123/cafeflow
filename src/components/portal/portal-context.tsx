"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { PORTAL_PATH, type Portal } from "@/lib/portals";

type Value = { portal: Portal; /** "/admin" or "/manager": links inside the panel */ base: string; stream: string };
const make = (portal: Portal): Value => ({ portal, base: PORTAL_PATH[portal], stream: `/api/stream?app=${portal}` });

const Ctx = createContext<Value>(make("admin"));

/** Screens shared by two portals (owner + manager panel, stock + bakery) learn here which one they are in. */
export function PortalProvider({ portal, children }: { portal: Portal; children: ReactNode }) {
  const value = useMemo(() => make(portal), [portal]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const usePortal = () => useContext(Ctx);
