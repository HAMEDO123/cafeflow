"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { ANIMATION_KEYS, type AnimationFiles, type AnimationKey } from "./animation-keys";
import styles from "./menu.module.css";

export { ANIMATION_KEYS, type AnimationFiles, type AnimationKey };

/** Bump to make Cloudflare fetch the clips again (2: the old Cloudflare copies broke Range requests, so iOS showed the fallback). */
const CLIP_VERSION = 4;

type Props = {
  /** Which clip to play: received | confirmed | preparing | ready | callWaiter | empty | loading. */
  step: AnimationKey;
  /** Clips present in public/animations (found on the server, see animation-files.ts). */
  files: AnimationFiles;
  /** Image for the fallback cup (e.g. a product of the order). Defaults to the logo. */
  fallbackImage?: string | null;
  /** Box size in px (square). */
  size?: number;
  className?: string;
};

/**
 * Slot for CafeFlow's branded character clips (a barista in a black t-shirt and cap).
 * The cut-out clips (<step>-clear.*) have no background and sit right on the page in both themes.
 * A clip without a cut-out (and the white-steam fallback) is made for black: in the light theme its
 * box becomes a deliberate black rounded "screen" with a soft ring and shadow.
 * Otherwise plays /animations/<step>.webm or .mp4 (muted, looping, inline) when the file exists in
 * public/animations/; otherwise shows a floating cup with CSS steam. See public/animations/README.md.
 */
export function StatusAnimation({ step, files, fallbackImage, size = 168, className }: Props) {
  const exts = files[step] ?? [];
  const [failed, setFailed] = useState<Partial<Record<AnimationKey, boolean>>>({});
  const useVideo = exts.length > 0 && !failed[step];
  const clear = useVideo && exts.includes("clear");

  return (
    <div
      className={cn(
        "relative mx-auto",
        !clear && "light:overflow-hidden light:rounded-[28px] light:bg-black light:shadow-[0_18px_40px_-18px_rgb(0_0_0/.45)] light:ring-1 light:ring-black/10",
        className,
      )}
      style={{ width: size, height: size }}
      aria-hidden
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={useVideo ? `v-${step}` : `f-${step}`}
          className="absolute inset-0"
          initial={{ opacity: 0, scale: 0.92 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.96 }}
          transition={{ duration: 0.28 }}
        >
          {clear ? (
            <ClearClip step={step} onFail={() => setFailed((f) => ({ ...f, [step]: true }))} />
          ) : useVideo ? (
            <LoopVideo step={step} exts={exts} onFail={() => setFailed((f) => ({ ...f, [step]: true }))} />
          ) : (
            <Fallback step={step} image={fallbackImage} size={size} />
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/** Safari (and every browser on an iPhone) plays VP9 but paints its transparency black: it gets the WebP. */
const isWebKit = () => {
  const ua = navigator.userAgent;
  return /iP(hone|ad|od)/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints > 1 || (/Safari\//.test(ua) && !/Chrome\//.test(ua))));
};

/** The character without any background: a transparent video, or an animated WebP where that isn't supported. */
function ClearClip({ step, onFail }: { step: AnimationKey; onFail: () => void }) {
  const [webp, setWebp] = useState<boolean | null>(null);
  useEffect(() => setWebp(isWebKit()), []);
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.muted = true;
    // Autoplay refused (battery saver): the WebP moves by itself.
    video.play().catch(() => setWebp(true));
  }, [webp, step]);
  if (webp === null) return null; // a moment, until the browser is known
  const src = `/animations/${step}-clear.${webp ? "webp" : "webm"}?v=${CLIP_VERSION}`;
  return webp ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" className="size-full object-contain" onError={onFail} />
  ) : (
    <video ref={ref} src={src} className="size-full object-contain" autoPlay muted loop playsInline preload="auto" disablePictureInPicture onError={() => setWebp(true)} />
  );
}

function LoopVideo({ step, exts, onFail }: { step: AnimationKey; exts: string[]; onFail: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const retried = useRef(false);
  useEffect(() => {
    retried.current = false;
    const video = ref.current;
    if (!video) return;
    video.muted = true; // iOS autoplay needs the muted property, not just the attribute
    video.play().catch(() => {
      /* autoplay blocked: the first frame still shows */
    });
  }, [step]);
  // One retry before the fallback: a cold Cloudflare edge can answer the very first Range request
  // with a plain 200, which iOS rejects; the second request goes through with a proper 206.
  const fail = () => {
    const video = ref.current;
    if (video && !retried.current) {
      retried.current = true;
      setTimeout(() => {
        video.load();
        video.play().catch(() => {});
      }, 400);
      return;
    }
    onFail();
  };
  return (
    <video
      ref={ref}
      className="size-full rounded-[28px] object-cover"
      autoPlay
      muted
      loop
      playsInline
      preload="auto"
      disablePictureInPicture
      onError={fail}
    >
      {exts.filter((ext) => ext !== "clear").map((ext) => (
        <source key={ext} src={`/animations/${step}.${ext}?v=${CLIP_VERSION}`} type={`video/${ext}`} onError={ext === exts[exts.length - 1] ? fail : undefined} />
      ))}
    </video>
  );
}

/** Floating white cup with steam (the Playful prototype), varied a little per step. */
function Fallback({ step, image, size }: { step: AnimationKey; image?: string | null; size: number }) {
  const circle = Math.round(size * 0.72);
  const useLogo = !image || step === "empty" || step === "callWaiter" || step === "loading";
  const steamy = step === "preparing" || step === "ready" || step === "received" || step === "confirmed";
  return (
    <div className="flex size-full flex-col items-center justify-end light:scale-[.84]">
      {steamy && (
        <svg
          width={circle * 0.5}
          height={size * 0.26}
          viewBox="0 0 60 40"
          fill="none"
          stroke="#fff"
          strokeWidth="2.4"
          strokeLinecap="round"
          className="mb-[-4px] overflow-visible"
        >
          {[14, 30, 46].map((x) => (
            <path
              key={x}
              className={cn(styles.steam, step === "preparing" && styles.steamFast)}
              d={`M${x} 38c-5-6 5-10 0-16s5-10 0-16`}
              opacity="0"
            />
          ))}
        </svg>
      )}
      <div
        className={cn(
          "relative grid place-items-center rounded-full bg-white shadow-[0_18px_40px_-12px_rgba(255,255,255,.18)]",
          step === "empty" ? styles.wobble : styles.float,
        )}
        style={{ width: circle, height: circle }}
      >
        <span className="absolute inset-0 grid place-items-center overflow-hidden rounded-full">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={useLogo ? "/cafeflow-icon-512.png" : image!}
            alt=""
            className={cn("object-contain", useLogo ? "rounded-[18%]" : "")}
            style={useLogo ? { width: circle * 0.62, height: circle * 0.62 } : { width: circle * 0.8, height: circle * 0.8 }}
          />
        </span>
        {step === "ready" && (
          <span className="absolute -bottom-1 end-1 grid size-9 place-items-center rounded-full border-[3px] border-bg bg-action light:border-black text-white">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          </span>
        )}
        {step === "callWaiter" && (
          <span className="absolute -bottom-1 end-1 grid size-9 place-items-center rounded-full border-[3px] border-bg bg-season light:border-black text-white">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
              <path d="M10 21a2 2 0 0 0 4 0" />
            </svg>
          </span>
        )}
      </div>
    </div>
  );
}
