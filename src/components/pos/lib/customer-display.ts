/**
 * The customer screen (/pos/display) mirrors the till it was opened from: a second window on the
 * same device (a second monitor or the till's customer-facing screen). The till writes what the
 * guest should see into localStorage; the display window hears it through the "storage" event, so
 * it needs no server and keeps working with no connection.
 */
export const DISPLAY_KEY = "cafeflow.pos.display";

export type DisplayLine = { key: string; nameAr: string; nameEn: string; metaAr: string[]; metaEn: string[]; qty: number; total: number };

export type DisplayState =
  | { kind: "idle"; locale: "ar" | "en"; at: number }
  | {
      kind: "order";
      locale: "ar" | "en";
      at: number;
      lines: DisplayLine[];
      subtotal: number;
      discount: number;
      tax: number;
      taxRate: number;
      total: number;
      paid: number;
      due: number;
    }
  | { kind: "paid"; locale: "ar" | "en"; at: number; total: number; change: number };

export function publishDisplay(state: DisplayState): void {
  try {
    localStorage.setItem(DISPLAY_KEY, JSON.stringify(state));
  } catch {
    /* private mode / storage off: the customer screen just stays as it was */
  }
}

export function readDisplay(): DisplayState | null {
  try {
    const raw = localStorage.getItem(DISPLAY_KEY);
    return raw ? (JSON.parse(raw) as DisplayState) : null;
  } catch {
    return null;
  }
}

/** Calls `fn` whenever the till writes a new state (from another window of this browser). */
export function subscribeDisplay(fn: (s: DisplayState | null) => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === DISPLAY_KEY) fn(readDisplay());
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

/** Opens the customer screen in its own window, on a second screen when the browser can tell (Chrome asks once). */
export async function openCustomerDisplay(): Promise<void> {
  let features = "popup,width=1024,height=700";
  try {
    const w = window as Window & { getScreenDetails?: () => Promise<{ screens: Array<{ availLeft: number; availTop: number; availWidth: number; availHeight: number; isPrimary: boolean }>; currentScreen: { isPrimary: boolean } }> };
    if (w.getScreenDetails) {
      const d = await w.getScreenDetails();
      const other = d.screens.find((s) => s.isPrimary !== d.currentScreen.isPrimary) ?? d.screens.find((s) => !s.isPrimary);
      if (other) features = `popup,left=${other.availLeft},top=${other.availTop},width=${other.availWidth},height=${other.availHeight}`;
    }
  } catch {
    /* permission refused or one screen: a normal window, dragged over by hand */
  }
  window.open("/pos/display", "cafeflow-customer-display", features);
}
