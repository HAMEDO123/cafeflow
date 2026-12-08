import type { ButtonHTMLAttributes, Ref } from "react";
import { cn } from "@/lib/cn";

export type ChipProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  active?: boolean;
  /** "season" = orange outline even when inactive (seasonal / featured category). Active chips are always filled orange. */
  tone?: "default" | "season";
  ref?: Ref<HTMLButtonElement>;
};

/** Outlined pill used for category tabs and filters. */
export function Chip({ active, tone = "default", className, type = "button", ...rest }: ChipProps) {
  return (
    <button
      type={type}
      aria-pressed={active}
      className={cn(
        "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-base font-semibold whitespace-nowrap transition-colors",
        active
          ? "border-season bg-season text-white"
          : tone === "season"
            ? "border-season-line text-season-ink hover:bg-season-soft"
            : "border-line-2 text-ink-2 hover:border-line-strong hover:text-ink",
        className,
      )}
      {...rest}
    />
  );
}
