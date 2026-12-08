"use client";

import { useEffect, useRef } from "react";

/**
 * While `open`, the phone's back button closes the overlay instead of leaving the page:
 * a history entry is pushed on open and popped when the overlay is closed from the UI.
 */
export function useBackClose(open: boolean, onClose: () => void, id: string) {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    // Keep Next's own history state (it reloads the page on entries it doesn't recognise).
    const marker = { ...(window.history.state ?? {}), cafeflowOverlay: id };
    window.history.pushState(marker, "");
    let poppedByBack = false;
    const onPop = () => {
      poppedByBack = true;
      closeRef.current();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // Closed from the UI: drop the entry we pushed so back works normally afterwards.
      if (!poppedByBack && (window.history.state as { cafeflowOverlay?: string } | null)?.cafeflowOverlay === id) window.history.back();
    };
  }, [open, id]);
}

/** Locks page scroll while an overlay is open. */
export function useScrollLock(locked: boolean) {
  useEffect(() => {
    if (!locked) return;
    const el = document.documentElement;
    const prev = el.style.overflow;
    el.style.overflow = "hidden";
    return () => {
      el.style.overflow = prev;
    };
  }, [locked]);
}
