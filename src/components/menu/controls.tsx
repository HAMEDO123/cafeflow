"use client";

import { motion } from "motion/react";
import { useId, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";

export type SegmentOption<V extends string | number> = { value: V; label: ReactNode; aria?: string };

/** Immersive segmented control: a white thumb slides between options (works in RTL and LTR). */
export function SegmentedControl<V extends string | number>({
  options,
  value,
  onChange,
  label,
}: {
  options: SegmentOption<V>[];
  value: V | null;
  onChange: (value: V) => void;
  label: string;
}) {
  const layoutId = useId();
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="grid rounded-[14px] border border-line bg-field p-1"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={o.aria}
            onClick={() => onChange(o.value)}
            className={cn(
              "relative min-h-11 rounded-[10px] px-2 py-2 text-[14px] font-semibold transition-colors duration-200",
              active ? "text-invert-ink" : "text-price",
            )}
          >
            {active && <motion.span layoutId={layoutId} className="absolute inset-0 rounded-[10px] bg-invert shadow-thumb" transition={spring.thumb} />}
            <span className="relative z-[1] flex flex-col items-center leading-tight">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Animated on/off switch (add-ons). */
export function ToggleSwitch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative flex h-[30px] w-[50px] shrink-0 items-center rounded-full p-[3px] transition-colors duration-200",
        checked ? "justify-end bg-action" : "justify-start bg-line-3",
        "before:absolute before:-inset-2 before:content-['']",
      )}
    >
      <motion.span layout transition={{ type: "spring", stiffness: 600, damping: 32 }} className="block size-6 rounded-full bg-white shadow" />
    </button>
  );
}

/** Wrapping pills for single-choice groups with many options (e.g. 17 flavours). */
export function OptionPill({ active, onClick, children, label }: { active: boolean; onClick: () => void; children: ReactNode; label?: string }) {
  return (
    <motion.button
      type="button"
      role="radio"
      aria-checked={active}
      aria-label={label}
      whileTap={{ scale: 0.94 }}
      transition={spring.press}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-[14px] font-semibold transition-colors duration-200",
        active ? "border-invert bg-invert text-invert-ink" : "border-line-3 bg-transparent text-ink hover:border-line-hover",
      )}
    >
      {children}
    </motion.button>
  );
}
