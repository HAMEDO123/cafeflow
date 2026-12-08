"use client";

import { useEffect } from "react";
import { DEVICE_BRANCH_COOKIE } from "@/lib/portals";

/** Remembers on this device which branch's link was opened (renewed on every visit). */
export function PinDevice({ slug }: { slug: string }) {
  useEffect(() => {
    document.cookie = `${DEVICE_BRANCH_COOKIE}=${encodeURIComponent(slug)}; path=/; max-age=31536000; samesite=lax`;
  }, [slug]);
  return null;
}

/** Forgets it: the sign-in asks for the branch again. */
export function unpinDevice() {
  document.cookie = `${DEVICE_BRANCH_COOKIE}=; path=/; max-age=0; samesite=lax`;
}
