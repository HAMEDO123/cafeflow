"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "@/i18n/client";

/** Screens that may reload by themselves once idle: nothing is typed there that a reload could lose. */
const AUTO = [/^\/pos(\/|$)/, /^\/waiter(\/|$)/, /^\/bar(\/|$)/, /^\/manager\/?$/, /^\/admin\/?$/];
/** Guest pages are left alone (a guest's cart must never vanish). */
const GUEST = [/^\/t\//, /^\/d\//, /^\/r\//, /^\/menu(\/|$)/];

declare global {
  interface Window {
    /** Set by a screen while it holds work a reload would lose (the POS ticket's unsent lines). */
    __cafeflowUnsaved?: boolean;
  }
}

/** Marks that this screen holds unsaved work, so a new version waits instead of reloading. */
export function setUnsaved(flag: boolean): void {
  if (typeof window !== "undefined") window.__cafeflowUnsaved = flag;
}

/**
 * Watches for a new version of the app going live. Staff screens stay open all day, so after a deploy
 * they would keep running the old code: the POS, waiter and barista screens and the dashboards reload
 * by themselves once nobody is using them; any other staff page shows a small bar to reload.
 */
export function VersionWatch({ current }: { current: string | null }) {
  const pathname = usePathname() ?? "/";
  const { locale } = useLocale();
  const [pending, setPending] = useState(false);
  const lastActive = useRef(Date.now());
  const guest = GUEST.some((r) => r.test(pathname));
  const auto = AUTO.some((r) => r.test(pathname));

  useEffect(() => {
    if (!current || guest) return;
    let alive = true;
    const check = async () => {
      try {
        const r = await fetch("/api/version", { cache: "no-store" });
        const { v } = (await r.json()) as { v: string | null };
        if (alive && v && v !== current) setPending(true);
      } catch {
        // offline or restarting: try again later
      }
    };
    const timer = setInterval(check, 90_000);
    const onShow = () => document.visibilityState === "visible" && void check();
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("online", check);
    window.addEventListener("focus", check);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("online", check);
      window.removeEventListener("focus", check);
    };
  }, [current, guest]);

  useEffect(() => {
    const mark = () => (lastActive.current = Date.now());
    const events = ["pointerdown", "keydown", "touchstart", "wheel"] as const;
    for (const e of events) window.addEventListener(e, mark, { passive: true });
    return () => {
      for (const e of events) window.removeEventListener(e, mark);
    };
  }, []);

  useEffect(() => {
    if (!pending || !auto) return;
    const busy = () => {
      if (window.__cafeflowUnsaved) return true;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return true;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')) return true;
      return false;
    };
    const tick = () => {
      if (busy()) return;
      if (document.visibilityState === "hidden" || Date.now() - lastActive.current > 20_000) window.location.reload();
    };
    const timer = setInterval(tick, 5_000);
    return () => clearInterval(timer);
  }, [pending, auto]);

  if (!pending || guest || auto) return null;
  return (
    <div className="fixed inset-x-0 bottom-3 z-[90] flex justify-center px-4 print:hidden" data-new-version>
      <button type="button" onClick={() => window.location.reload()} className="rounded-full bg-invert px-5 py-3 text-sm font-bold text-invert-ink shadow-pop">
        {locale === "ar" ? "في نسخة جديدة من النظام، اكبس للتحديث" : "A new version is ready. Tap to reload"}
      </button>
    </div>
  );
}
