/**
 * Short chime for new QR orders (Web Audio, no asset) and light haptics.
 * The AudioContext is unlocked on the first pointer press (browsers need a gesture).
 */
let ctx: AudioContext | null = null;

export function unlockAudio() {
  if (typeof window === "undefined") return;
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    ctx ??= new Ctor();
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    /* audio unavailable */
  }
}

export function chime() {
  const ac = ctx;
  if (!ac || ac.state !== "running") return;
  const now = ac.currentTime;
  [880, 1318.5].forEach((freq, i) => {
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    const start = now + i * 0.14;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.22, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.45);
    osc.connect(gain).connect(ac.destination);
    osc.start(start);
    osc.stop(start + 0.5);
  });
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Short vibration on supporting devices (skipped with reduced motion). */
export function haptic(pattern: number | number[] = 8) {
  if (typeof navigator === "undefined" || reducedMotion()) return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* not supported */
  }
}
