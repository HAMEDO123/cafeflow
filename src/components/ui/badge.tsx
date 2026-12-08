import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export type BadgeTone = "neutral" | "tag" | "season" | "success" | "warning" | "danger" | "info";

const tones: Record<BadgeTone, string> = {
  neutral: "bg-control text-ink-2",
  tag: "bg-tag text-tag-ink",
  season: "bg-season-soft text-season-ink",
  success: "bg-action-soft text-success-ink",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger-ink",
  info: "bg-info-soft text-info-ink",
};

export type BadgeProps = HTMLAttributes<HTMLSpanElement> & { tone?: BadgeTone; size?: "sm" | "md" };

/** Small pill: product tags (11px like CafeFlow), order/payment statuses. */
export function Badge({ tone = "neutral", size = "sm", className, ...rest }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full font-bold whitespace-nowrap",
        size === "sm" ? "px-[7px] py-px text-[11px]" : "px-2.5 py-0.5 text-xs",
        tones[tone],
        className,
      )}
      {...rest}
    />
  );
}
