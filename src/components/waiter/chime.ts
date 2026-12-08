"use client";

/**
 * Notification sounds made with WebAudio (no audio files to load). Each kind has its own shape so
 * a waiter can tell them apart without looking:
 *   order  bright rising "ding-dong" (two notes up)
 *   call   urgent bell: the same high note rung four times fast
 *   bill   descending three-note "da-da-dum"
 *   paid   cash register: a short click, then a quick happy arpeggio up
 * Browsers only allow sound after a user gesture, so call unlockChime() from a tap (the PIN entry
 * counts) before the first chime.
 */
let ctx: AudioContext | null = null;

export type ChimeKind = "order" | "call" | "bill" | "paid";

export function unlockChime(): void {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    ctx ??= new Ctor();
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    /* no audio */
  }
}

/** True once the browser lets us play sound (after the first tap on the page). */
export function chimeReady(): boolean {
  return !!ctx && ctx.state === "running";
}

type Note = { freq: number; at: number; len: number; type?: OscillatorType; vol?: number };

const SOUNDS: Record<ChimeKind, Note[]> = {
  order: [
    { freq: 784, at: 0, len: 0.32 },
    { freq: 1175, at: 0.16, len: 0.42 },
  ],
  call: [0, 0.13, 0.26, 0.39].map((at) => ({ freq: 1319, at, len: 0.12, type: "triangle" as const, vol: 0.4 })),
  bill: [
    { freq: 1047, at: 0, len: 0.2, type: "triangle" },
    { freq: 880, at: 0.18, len: 0.2, type: "triangle" },
    { freq: 659, at: 0.36, len: 0.5, type: "triangle" },
  ],
  paid: [
    { freq: 2400, at: 0, len: 0.04, type: "square", vol: 0.12 }, // register click
    { freq: 1047, at: 0.06, len: 0.18 },
    { freq: 1319, at: 0.12, len: 0.18 },
    { freq: 1568, at: 0.18, len: 0.18 },
    { freq: 2093, at: 0.24, len: 0.55, vol: 0.3 },
  ],
};

const VIBRATE: Record<ChimeKind, number | number[]> = {
  order: 120,
  call: [90, 60, 90, 60, 90],
  bill: [200, 80, 200],
  paid: [60, 40, 60],
};

export function playChime(kind: ChimeKind = "order"): void {
  if (!ctx || ctx.state !== "running") return;
  const start = ctx.currentTime + 0.01;
  for (const n of SOUNDS[kind]) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = n.type ?? "sine";
    osc.frequency.value = n.freq;
    const t0 = start + n.at;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(n.vol ?? 0.35, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.len);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + n.len + 0.02);
  }
  navigator.vibrate?.(VIBRATE[kind]);
}
