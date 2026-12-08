"use client";

import { Delete } from "@/components/ui/icons";
import { useCallback, useEffect, useState } from "react";
import { commonDict } from "@/i18n/dictionaries/common";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/cn";

export type PinPadProps = {
  length?: number;
  /** Called with the PIN once `length` digits are entered. Return/resolve false to clear (wrong PIN). */
  onComplete: (pin: string) => void | boolean | Promise<void | boolean>;
  disabled?: boolean;
  /** Error text shown under the dots (e.g. "Wrong PIN"). */
  error?: string | null;
  label?: string;
  className?: string;
};

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "back"] as const;

/**
 * 4-digit PIN entry: dot indicators + 3x4 keypad. Physical keyboard works too (digits,
 * Backspace, Escape). The keypad is always laid out LTR like a phone keypad.
 */
export function PinPad({ length = 4, onComplete, disabled, error, label, className }: PinPadProps) {
  const t = useT(commonDict);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = disabled || busy;

  const press = useCallback(
    (key: (typeof KEYS)[number]) => {
      if (locked) return;
      if (key === "clear") return setPin("");
      if (key === "back") return setPin((p) => p.slice(0, -1));
      setPin((p) => (p.length < length ? p + key : p));
    },
    [locked, length],
  );

  useEffect(() => {
    if (pin.length !== length) return;
    let cancelled = false;
    setBusy(true);
    Promise.resolve(onComplete(pin))
      .then((result) => {
        if (!cancelled && result === false) setPin("");
      })
      .catch(() => !cancelled && setPin(""))
      .finally(() => !cancelled && setBusy(false));
    return () => {
      cancelled = true;
    };
    // onComplete identity changes should not re-submit
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin, length]);

  // Clear dots when a new error arrives.
  useEffect(() => {
    if (error) setPin("");
  }, [error]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Typing in a text field on the same screen (e.g. the name on the sign-in page) is not PIN entry.
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (/^\d$/.test(e.key)) press(e.key as (typeof KEYS)[number]);
      else if (e.key === "Backspace") press("back");
      else if (e.key === "Escape") press("clear");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [press]);

  return (
    <div className={cn("mx-auto flex w-full max-w-xs flex-col items-center gap-5", className)}>
      <div className="flex flex-col items-center gap-2">
        <p className="text-sm text-ink-2">{label ?? t("enterPin")}</p>
        <div key={error ? "no" : "pin"} className={cn("flex gap-3", error && "pin-no")} role="status" aria-live="polite" aria-label={`${pin.length} / ${length}`} dir="ltr">
          {Array.from({ length }, (_, i) => (
            <span
              key={i}
              style={busy ? { animationDelay: `${i * 90}ms` } : undefined}
              className={cn("size-4 rounded-full border-2 transition-colors duration-200", i < pin.length ? "pin-dot-on border-season bg-season shadow-[0_0_16px_-2px_var(--color-season)]" : "border-line-strong", busy && "pin-wait", error && "border-danger")}
            />
          ))}
        </div>
        <p className="min-h-5 text-sm text-danger" role="alert">
          {error}
        </p>
      </div>
      <div className="grid w-full grid-cols-3 gap-3" dir="ltr">
        {KEYS.map((key) => {
          const isDigit = /^\d$/.test(key);
          return (
            <button
              key={key}
              type="button"
              disabled={locked || (key === "back" && !pin) || (key === "clear" && !pin)}
              onClick={() => press(key)}
              aria-label={isDigit ? t("pinDigit", { digit: key }) : key === "back" ? t("deleteDigit") : t("clearPin")}
              className={cn(
                "btn-live flex h-16 items-center justify-center rounded-[22px] border border-line text-2xl font-semibold",
                "disabled:opacity-40",
                isDigit ? "bg-control hover:bg-control-hover active:bg-line" : "bg-transparent text-base text-ink-2 hover:bg-control",
              )}
            >
              {key === "back" ? <Delete className="size-6" aria-hidden /> : key === "clear" ? t("clearPin") : key}
            </button>
          );
        })}
      </div>
    </div>
  );
}
