"use client";

import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";
import { LiveSurfaces, PopFields, Tips } from "@/components/ui/pop-fields";
import { RouteBar } from "@/components/ui/route-bar";
import { ToastProvider } from "@/components/ui/toast";
import { LocaleProvider } from "@/i18n/client";
import type { Locale } from "@/i18n/config";
import type { Theme } from "@/lib/theme";
import { ThemeProvider } from "@/lib/use-theme";

/** Client providers for every page: language, theme, motion defaults (reduced motion honoured), toasts. */
export function Providers({ locale, theme, children }: { locale: Locale; theme: Theme; children: ReactNode }) {
  return (
    <LocaleProvider initialLocale={locale}>
      <ThemeProvider initialTheme={theme}>
        <MotionConfig reducedMotion="user" transition={{ type: "spring", stiffness: 400, damping: 30 }}>
          <ToastProvider>
            {children}
            <PopFields />
            <Tips />
            <LiveSurfaces />
            <RouteBar />
          </ToastProvider>
        </MotionConfig>
      </ThemeProvider>
    </LocaleProvider>
  );
}
