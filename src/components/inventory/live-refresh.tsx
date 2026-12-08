"use client";

import { usePortal } from "@/components/portal/portal-context";
import { useLiveRefresh } from "./shared";

/** Drop into a server component: re-renders the page when matching events arrive over SSE. */
export function LiveRefresh({ types, every = 350 }: { types: string[]; /** at most once per this many ms */ every?: number }) {
  useLiveRefresh(usePortal().stream, (e) => types.some((p) => e.type.startsWith(p)), every);
  return null;
}
