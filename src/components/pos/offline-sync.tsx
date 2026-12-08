"use client";

import { CloudOff } from "@/components/ui/icons";
import { useEffect, useSyncExternalStore } from "react";
import { usePosText } from "./lib/i18n";
import { flushQueue, readQueue, serverQueue, subscribeQueue, type OfflineOp } from "./lib/offline";

/** The sales kept on this device, live (every tab of the till sees the same list). */
export function useOfflineQueue(): OfflineOp[] {
  return useSyncExternalStore(subscribeQueue, readQueue, serverQueue);
}

/**
 * Mounted once on every till page (signed in or not). Uploads the sales kept on this device whenever
 * the server answers: right away, every 15 seconds while any wait, and when the network comes back.
 * Also installs the till's service worker, so the page still opens with no connection.
 * `pill`: shows how many are waiting (for the sign-in screen, which has no top bar).
 */
export function OfflineSync({ pill = false }: { pill?: boolean }) {
  const { t } = usePosText();
  const queue = useOfflineQueue();
  const waiting = queue.filter((s) => s.state === "waiting").length;
  const failed = queue.length - waiting;

  useEffect(() => {
    if (!waiting) return;
    void flushQueue();
    const timer = setInterval(() => void flushQueue(), 15_000);
    const again = () => void flushQueue();
    window.addEventListener("online", again);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", again);
    };
  }, [waiting]);

  useEffect(() => {
    // Service workers need https (or localhost): on the café's plain-http LAN the till still keeps
    // offline sales, it just can't reopen the page after a reload with no connection.
    if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker
      .register("/pos-sw.js", { scope: "/pos" })
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => {
        // What this page already loaded before the worker was in charge, so it can open offline next time.
        const urls = performance.getEntriesByType("resource").map((e) => e.name);
        reg.active?.postMessage({ type: "keep", urls, page: location.href });
      })
      .catch(() => undefined);
  }, []);

  if (!pill || queue.length === 0) return null;
  return (
    <div role="status" className="fixed inset-x-0 bottom-4 z-50 flex justify-center px-4">
      <div className="flex items-center gap-2 rounded-full bg-invert px-4 py-2.5 text-[13px] font-semibold text-invert-ink shadow-pop">
        <CloudOff className="size-4" aria-hidden />
        {waiting > 0 && <span>{t("offlineWaiting", { n: waiting })}</span>}
        {failed > 0 && <span className="text-[#ff8a80]">{t("offlineFailed", { n: failed })}</span>}
      </div>
    </div>
  );
}
