"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { clockText } from "./lib/format";
import { usePosText } from "./lib/i18n";

/** Live Amman clock (client only, so server and client markup match). */
export function Clock({ className }: { className?: string }) {
  const { locale } = usePosText();
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(id);
  }, []);
  return (
    <span className={cn("tabular min-w-12 text-sm text-ink-2", className)} suppressHydrationWarning>
      {now ? clockText(now, locale) : ""}
    </span>
  );
}

/** Ticks every 30 s; used for "time ago" chips. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
