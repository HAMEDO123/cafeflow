import type { HTMLAttributes, Ref } from "react";
import { cn } from "@/lib/cn";

export type CardProps = HTMLAttributes<HTMLDivElement> & {
  /** Adds hover/press styling for clickable cards. */
  interactive?: boolean;
  ref?: Ref<HTMLDivElement>;
};

export function Card({ interactive, className, ...rest }: CardProps) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-card border border-line bg-surface",
        interactive && "cursor-pointer transition-colors hover:border-line-strong",
        className,
      )}
      {...rest}
    />
  );
}

export function CardBody({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-4", className)} {...rest} />;
}

export function CardHeader({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex items-center justify-between gap-3 border-b border-line px-4 py-3", className)} {...rest} />;
}
