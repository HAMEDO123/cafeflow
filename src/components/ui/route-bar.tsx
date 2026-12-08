"use client";

import { AnimatePresence, motion } from "motion/react";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

/** A bright line along the top from the moment a link is pressed until its page is there. */
export function RouteBar() {
  return (
    <Suspense fallback={null}>
      <Bar />
    </Suspense>
  );
}

function Bar() {
  const pathname = usePathname();
  const search = useSearchParams();
  const [on, setOn] = useState(false);
  useEffect(() => setOn(false), [pathname, search]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const click = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.("a");
      if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || a.target === "_blank" || a.hasAttribute("download")) return;
      const to = new URL(a.href, location.href);
      if (to.origin !== location.origin || (to.pathname === location.pathname && to.search === location.search)) return;
      setOn(true);
      clearTimeout(timer);
      timer = setTimeout(() => setOn(false), 9000);
    };
    document.addEventListener("click", click, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("click", click, true);
    };
  }, []);
  return <AnimatePresence>{on && <motion.span className="route-bar" aria-hidden initial={{ scaleX: 0, opacity: 1 }} animate={{ scaleX: 0.92 }} exit={{ scaleX: 1, opacity: 0 }} transition={{ scaleX: { duration: 5, ease: [0.1, 0.7, 0.2, 1] }, opacity: { duration: 0.35 } }} />}</AnimatePresence>;
}
