"use client";

import { motion } from "motion/react";
import { useId, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";

export type SegmentedOption<V extends string | number> = { value: V; label: ReactNode; sub?: ReactNode; disabled?: boolean };

/**
 * Segmented control with a sliding white thumb (the menu's size control). Each segment is a
 * real radio-like button (aria-pressed); the thumb slides with a spring via a shared layoutId.
 */
export function Segmented<V extends string | number>({
  value,
  onChange,
  options,
  label,
  size = "md",
  className,
}: {
  value: V | null;
  onChange: (value: V) => void;
  options: SegmentedOption<V>[];
  label: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const id = useId();
  return (
    <div role="group" aria-label={label} className={cn("flex rounded-control border border-line bg-control p-1", className)}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            aria-pressed={active}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              "relative flex min-w-0 flex-1 flex-col items-center justify-center rounded-[9px] px-2 font-semibold transition-colors disabled:opacity-40",
              size === "md" ? "min-h-12 text-[15px]" : "min-h-11 text-sm",
              active ? "text-bg" : "text-ink-2 hover:text-ink",
            )}
          >
            {active && <motion.span layoutId={`seg-${id}`} transition={spring.thumb} className="absolute inset-0 rounded-[9px] bg-ink" aria-hidden />}
            <span className="relative truncate leading-tight">{o.label}</span>
            {o.sub && <span className={cn("relative text-[11px] font-medium leading-tight", active ? "text-bg/70" : "text-ink-3")}>{o.sub}</span>}
          </button>
        );
      })}
    </div>
  );
}
