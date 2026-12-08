/** Pop-ups open from the thing that was touched. This remembers where that was. */
let last = { x: -1, y: -1, at: 0 };
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", (e) => (last = { x: e.clientX, y: e.clientY, at: Date.now() }), { capture: true, passive: true });
}

/** The point the last tap was at, if it was recent (a pop-up opened by the keyboard or an event has none). */
export const tapPoint = (): { x: number; y: number } | null => (Date.now() - last.at < 1500 && last.x >= 0 ? { x: last.x, y: last.y } : null);

export const calmMotion = () => typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const root = () => getComputedStyle(document.documentElement);
export const springEase = () => root().getPropertyValue("--spring").trim() || "cubic-bezier(.2,1.3,.4,1)";
export const calmEase = () => root().getPropertyValue("--calm").trim() || "cubic-bezier(.2,.8,.2,1)";
