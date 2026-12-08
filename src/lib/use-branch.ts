"use client";

import { useLayoutEffect } from "react";
import { bindBranch } from "./api";
import type { Portal } from "./portals";

/** Says which branch this portal's screen shows; before any effect of the screen makes a call. */
export function useBranch(app: Portal, branchId: number | null): void {
  useLayoutEffect(() => {
    bindBranch(app, branchId);
    return () => bindBranch(app, null);
  }, [app, branchId]);
}
