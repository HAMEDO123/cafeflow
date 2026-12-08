import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "@/lib/cn";
import { Spinner } from "./spinner";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "season" | "light";
export type ButtonSize = "sm" | "md" | "lg" | "xl" | "icon";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-action text-white hover:bg-action-hover active:bg-action-press",
  secondary: "border border-line bg-transparent text-ink hover:bg-control",
  ghost: "bg-transparent text-ink-2 hover:bg-control hover:text-ink",
  danger: "bg-danger text-white hover:brightness-110",
  season: "bg-season text-white hover:brightness-110",
  light: "bg-ink text-bg hover:bg-ink-2",
};

const sizes: Record<ButtonSize, string> = {
  sm: "h-11 px-3 text-sm", // 44px minimum touch target
  md: "h-12 px-4 text-[15px]",
  lg: "h-13 px-5 text-base", // 52px: CafeFlow's sheet buttons
  xl: "h-16 px-6 text-lg", // POS touch targets
  icon: "size-11 p-0",
};

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  block?: boolean;
  /** Icon or element before the label (start side in RTL and LTR). */
  start?: ReactNode;
  end?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
};

export function Button({ variant = "primary", size = "md", loading, block, start, end, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        "btn-live inline-flex select-none items-center justify-center gap-2 rounded-control font-semibold whitespace-nowrap",
        "disabled:cursor-not-allowed disabled:opacity-50",
        variants[variant],
        sizes[size],
        block && "w-full",
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner /> : start}
      {children}
      {end}
    </button>
  );
}
