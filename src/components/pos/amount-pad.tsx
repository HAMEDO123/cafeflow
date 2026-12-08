"use client";

import { Delete } from "@/components/ui/icons";
import { motion } from "motion/react";
import { useEffect } from "react";
import { cn } from "@/lib/cn";
import { latinDigits } from "@/lib/money";
import { usePosText } from "./lib/i18n";

/**
 * Money keypad: the value is text in JOD ("12.5"), converted with toFils. Up to 3 decimals.
 * Physical keys work while `keyboard` is true.
 */
export function toFils(text: string): number {
  if (!text || text === ".") return 0;
  return Math.round(Number(text) * 1000);
}

/** Cleans typed money text the same way the keypad limits it: digits, one dot, 3 decimals, 7 digits. */
export function cleanAmountText(raw: string): string {
  let v = latinDigits(raw).replace(",", ".").replace(/[^\d.]/g, "");
  const dot = v.indexOf(".");
  if (dot !== -1) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, "").slice(0, 3);
  if (v.startsWith(".")) v = "0" + v;
  return v.replace(".", "").length > 7 ? v.slice(0, -1) : v;
}

export function filsToText(fils: number): string {
  if (!fils) return "";
  return String(fils / 1000);
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"] as const;

export function AmountPad({ value, onChange, keyboard = true, disabled = false, className }: { value: string; onChange: (v: string) => void; keyboard?: boolean; disabled?: boolean; className?: string }) {
  const { t } = usePosText();
  const press = (k: (typeof KEYS)[number]) => {
    if (k === "back") return onChange(value.slice(0, -1));
    if (k === ".") return value.includes(".") ? undefined : onChange(value ? value + "." : "0.");
    const [, dec] = value.split(".");
    if (dec !== undefined && dec.length >= 3) return;
    if (value === "0") return onChange(k);
    if (value.replace(".", "").length >= 7) return;
    onChange(value + k);
  };

  useEffect(() => {
    if (!keyboard || disabled) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (/^\d$/.test(e.key)) press(e.key as (typeof KEYS)[number]);
      else if (e.key === "." || e.key === ",") press(".");
      else if (e.key === "Backspace") press("back");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className={cn("grid grid-cols-3 gap-2", className)} dir="ltr">
      {KEYS.map((k) => (
        <motion.button
          key={k}
          type="button"
          whileTap={disabled ? undefined : { scale: 0.92 }}
          disabled={disabled}
          onClick={() => press(k)}
          aria-label={k === "back" ? t("back") : k}
          className="grid h-14 place-items-center rounded-control border border-line-strong bg-key text-xl font-semibold text-ink hover:bg-control-hover disabled:pointer-events-none disabled:opacity-35"
        >
          {k === "back" ? <Delete className="size-5" aria-hidden /> : k}
        </motion.button>
      ))}
    </div>
  );
}
