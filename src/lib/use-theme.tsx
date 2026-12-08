"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { calmMotion, tapPoint } from "./pop";
import { isTheme, THEME_COLOR, THEME_COOKIE, THEME_STORAGE_KEY, type Theme } from "./theme";

type ThemeContextValue = {
  theme: Theme;
  /** Switches theme: updates <html data-theme> at once (with a short colour cross-fade), saves cookie + localStorage. */
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

const SWITCH_MS = 350;
let switchTimer: ReturnType<typeof setTimeout> | undefined;

function applyTheme(theme: Theme, animate: boolean) {
  const root = document.documentElement;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (animate && !reduce) {
    root.classList.add("theme-switching");
    clearTimeout(switchTimer);
    switchTimer = setTimeout(() => root.classList.remove("theme-switching"), SWITCH_MS);
  }
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => (m.content = THEME_COLOR[theme]));
}

function persistTheme(theme: Theme) {
  document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=31536000; samesite=lax`;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    /* storage blocked (private mode): the cookie is enough */
  }
}

const hasThemeCookie = () => document.cookie.split("; ").some((c) => c.startsWith(`${THEME_COOKIE}=`));

/** Holds the theme for every app. initialTheme comes from the cookie on the server (no flash). */
export function ThemeProvider({ initialTheme, children }: { initialTheme: Theme; children: ReactNode }) {
  const [theme, setState] = useState<Theme>(initialTheme);

  // Cookie cleared but localStorage remembers a choice: restore it (and the cookie).
  useEffect(() => {
    if (hasThemeCookie()) return;
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(THEME_STORAGE_KEY);
    } catch {
      return;
    }
    if (isTheme(stored) && stored !== initialTheme) {
      setState(stored);
      applyTheme(stored, false);
      persistTheme(stored);
    }
  }, [initialTheme]);

  const setTheme = useCallback((next: Theme) => {
    persistTheme(next);
    const point = tapPoint();
    const start = (document as Document & { startViewTransition?: (fn: () => void) => { ready: Promise<void> } }).startViewTransition?.bind(document);
    if (!start || !point || calmMotion()) {
      setState(next);
      applyTheme(next, true);
      return;
    }
    const far = Math.hypot(Math.max(point.x, innerWidth - point.x), Math.max(point.y, innerHeight - point.y));
    const vt = start(() =>
      flushSync(() => {
        setState(next);
        applyTheme(next, false);
      }),
    );
    void vt.ready.then(() =>
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${point.x}px ${point.y}px)`, `circle(${far}px at ${point.x}px ${point.y}px)`] },
        { duration: 620, easing: "cubic-bezier(.4,0,.15,1)", pseudoElement: "::view-transition-new(root)" },
      ),
    );
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({ theme, setTheme, toggleTheme: () => setTheme(theme === "dark" ? "light" : "dark") }),
    [theme, setTheme],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside <ThemeProvider>");
  return ctx;
}
