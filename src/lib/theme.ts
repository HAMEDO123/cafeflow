/** Colour theme: dark (CafeFlow's black brand, the default) or light. Shared by server and client. */
export type Theme = "dark" | "light";

export const DEFAULT_THEME: Theme = "dark";
/** Cookie holding the chosen theme; read on the server so the first paint has the right colours. */
export const THEME_COOKIE = "cafeflow-theme";
/** localStorage mirror (restores the choice if the cookie was cleared). */
export const THEME_STORAGE_KEY = "cafeflow-theme";

/** Browser chrome colour per theme (matches --color-bg in globals.css). */
export const THEME_COLOR: Record<Theme, string> = { dark: "#000000", light: "#f6f3ee" };

export const isTheme = (value: unknown): value is Theme => value === "dark" || value === "light";
