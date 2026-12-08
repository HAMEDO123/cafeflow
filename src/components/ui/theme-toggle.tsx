"use client";

import { Moon, Sun } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { commonDict } from "@/i18n/dictionaries/common";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { useTheme } from "@/lib/use-theme";

/**
 * Sun / moon that rotates and morphs on switch. Shows the theme you switch TO
 * (sun while dark, moon while light), matching the button's aria-label.
 */
export function ThemeIcon({ className }: { className?: string }) {
  const { theme } = useTheme();
  const Icon = theme === "dark" ? Sun : Moon;
  return (
    <span className={cn("relative grid size-[18px] place-items-center", className)} aria-hidden>
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={theme}
          className="absolute inset-0 grid place-items-center"
          initial={{ rotate: -120, scale: 0.4, opacity: 0 }}
          animate={{ rotate: 0, scale: 1, opacity: 1 }}
          exit={{ rotate: 120, scale: 0.4, opacity: 0 }}
          transition={{ type: "spring", stiffness: 420, damping: 26 }}
        >
          <Icon className="size-full" strokeWidth={2} />
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/** Round icon button that flips between dark and light (cookie + localStorage, shared by every app). */
export function ThemeToggle({ className }: { className?: string }) {
  const { theme, toggleTheme } = useTheme();
  const t = useT(commonDict);
  return (
    <motion.button
      type="button"
      onClick={toggleTheme}
      whileTap={{ scale: 0.9 }}
      aria-label={theme === "dark" ? t("switchToLight") : t("switchToDark")}
      title={theme === "dark" ? t("themeLight") : t("themeDark")}
      className={cn("grid size-11 shrink-0 place-items-center rounded-full border border-line bg-field text-ink-2 transition-colors hover:text-ink", className)}
    >
      <ThemeIcon />
    </motion.button>
  );
}
