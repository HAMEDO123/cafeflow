"use client";

import { Minus, Plus } from "@/components/ui/icons";
import { commonDict } from "@/i18n/dictionaries/common";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/cn";

export type QuantityStepperProps = {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  size?: "sm" | "md";
  className?: string;
};

/** − n + control (44px round buttons like CafeFlow's sheet). */
export function QuantityStepper({ value, onChange, min = 1, max = 99, size = "md", className }: QuantityStepperProps) {
  const t = useT(commonDict);
  const btn = cn(
    "flex shrink-0 items-center justify-center rounded-full bg-control text-ink transition-colors hover:bg-control-hover disabled:opacity-40",
    size === "md" ? "size-11" : "size-11 [&_svg]:size-3.5",
  );
  return (
    <div className={cn("inline-flex items-center gap-1.5", className)} role="group" aria-label={t("qty")}>
      <button type="button" className={btn} onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label={t("decrease")}>
        <Minus className="size-4" aria-hidden />
      </button>
      <span className="tabular min-w-[22px] text-center font-bold" aria-live="polite">
        {value}
      </span>
      <button type="button" className={btn} onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} aria-label={t("increase")}>
        <Plus className="size-4" aria-hidden />
      </button>
    </div>
  );
}
