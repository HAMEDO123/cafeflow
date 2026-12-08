"use client";

import { motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import styles from "./menu.module.css";

export const BellIcon = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
    <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
    <path d="M10 21a2 2 0 0 0 4 0" />
  </svg>
);

export const BillIcon = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
    <path d="M9 8h6M9 12h6M9 16h3" />
  </svg>
);

/** Pill button with the Playful ripple (an expanding white ring on every tap). */
export function RippleButton({
  onClick,
  children,
  className,
  active,
  label,
}: {
  onClick: () => void;
  children: ReactNode;
  className?: string;
  /** A call is already open: subtle orange outline. */
  active?: boolean;
  label?: string;
}) {
  const [ripples, setRipples] = useState<number[]>([]);
  return (
    <motion.button
      type="button"
      aria-label={label}
      whileTap={{ scale: 0.9 }}
      transition={spring.pop}
      onClick={() => {
        const id = Date.now();
        setRipples((r) => [...r.slice(-2), id]);
        setTimeout(() => setRipples((r) => r.filter((x) => x !== id)), 950);
        onClick();
      }}
      className={cn(
        "relative flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold text-ink",
        active ? "border-season-line bg-season-soft" : "border-line-strong bg-raised",
        className,
      )}
    >
      {ripples.map((id) => (
        <span key={id} aria-hidden className={cn("pointer-events-none absolute inset-0 rounded-full border-2 border-invert/70", styles.ripple)} />
      ))}
      {children}
    </motion.button>
  );
}
