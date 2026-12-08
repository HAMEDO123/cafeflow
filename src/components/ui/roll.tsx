"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { calmMotion } from "@/lib/pop";

const STRIP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

/**
 * A figure whose digits roll into place, and roll again when it changes ("159.20 د.أ"). A change also
 * flashes green or red once. Screen readers get the plain text.
 */
export function Roll({ text, className }: { text: string; className?: string }) {
  const [shown, setShown] = useState(false);
  const before = useRef(text);
  const [flash, setFlash] = useState<"up" | "down" | null>(null);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    if (calmMotion()) return setShown(true);
    // Rolls when it comes into view, not while it is below the fold.
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      setShown(true);
      io.disconnect();
    });
    io.observe(ref.current!);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    const num = (s: string) => Number(s.replace(/[^\d.-]/g, ""));
    const [a, b] = [num(before.current), num(text)];
    before.current = text;
    if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return;
    setFlash(b > a ? "up" : "down");
    const id = setTimeout(() => setFlash(null), 1400);
    return () => clearTimeout(id);
  }, [text]);

  // "159.20 د.أ" -> ["159.20", " د.أ"]: only the number itself is forced left-to-right.
  const runs = text.match(/[\d][\d.,:]*|[^\d]+/g) ?? [];
  return (
    <bdi ref={ref} className={cn("relative whitespace-nowrap transition-colors duration-700", flash === "up" && "text-success-ink", flash === "down" && "text-danger-ink", className)}>
      <span className="sr-only">{text}</span>
      <span aria-hidden>
        {runs.map((run, r) =>
          /\d/.test(run) ? (
            <span key={r} dir="ltr" className="inline-flex align-bottom">
              {[...run].map((c, i, all) => {
                // Counted from the right, so 99 -> 100 doesn't make every digit a different column.
                const key = all.length - i;
                if (!/\d/.test(c)) return <span key={`s${key}`}>{c}</span>;
                return (
                  <span key={`d${key}`} className="relative inline-block h-[1.25em] w-[0.62em] overflow-hidden leading-[1.25em]" style={{ maskImage: "linear-gradient(transparent, #000 14%, #000 86%, transparent)" }}>
                    <span className="absolute inset-x-0 top-0 block text-center" style={{ transform: `translateY(${shown ? -Number(c) * 10 : 0}%)`, transition: `transform ${0.9 + i * 0.07}s var(--calm)` }}>
                      {STRIP.map((n) => (
                        <span key={n} className="block h-[1.25em]">
                          {n}
                        </span>
                      ))}
                    </span>
                  </span>
                );
              })}
            </span>
          ) : (
            <span key={r} className="whitespace-pre">
              {run}
            </span>
          ),
        )}
      </span>
    </bdi>
  );
}
