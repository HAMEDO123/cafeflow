/** Keys of the status clips in public/animations/ (see public/animations/README.md). */
export const ANIMATION_KEYS = ["received", "confirmed", "preparing", "ready", "callWaiter", "empty", "loading"] as const;
export type AnimationKey = (typeof ANIMATION_KEYS)[number];
/**
 * For each key, the file extensions found (webm first, then mp4), led by "clear" when the cut-out pair
 * (<key>-clear.webm + <key>-clear.webp) is there. Missing key = use the CSS fallback.
 */
export type AnimationFiles = Partial<Record<AnimationKey, string[]>>;
