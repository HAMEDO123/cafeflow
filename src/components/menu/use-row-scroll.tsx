"use client";

import { useCallback, useEffect, useState, type RefObject } from "react";
import { cn } from "@/lib/cn";

type Options = {
  /** Map the vertical mouse wheel to horizontal scrolling while the row can still move (not for sticky bars). */
  wheel?: boolean;
  /** "item": arrows and wheel move one card (snap carousels); "page": most of the visible width. */
  step?: "item" | "page";
};

/**
 * Desktop affordances for a horizontal scroller whose scrollbar is hidden: mouse drag, optional
 * wheel mapping and the state for prev/next arrows. Touch keeps the native swipe. Works in RTL,
 * where scrollLeft runs from 0 to negative values.
 */
export function useRowScroll(ref: RefObject<HTMLElement | null>, { wheel = false, step = "page" }: Options = {}) {
  const [edges, setEdges] = useState({ prev: false, next: false });

  const stepPx = useCallback(() => {
    const el = ref.current;
    if (!el) return 0;
    if (step === "page") return el.clientWidth * 0.7;
    const first = el.firstElementChild as HTMLElement | null;
    const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
    return first ? first.getBoundingClientRect().width + gap : el.clientWidth * 0.8;
  }, [ref, step]);

  /** dir 1 = toward the end of the row (left in Arabic, right in English). */
  const scrollStep = useCallback(
    (dir: 1 | -1) => {
      const el = ref.current;
      if (!el) return;
      const rtl = getComputedStyle(el).direction === "rtl";
      el.scrollBy({ left: dir * (rtl ? -1 : 1) * stepPx(), behavior: "smooth" });
    },
    [ref, stepPx],
  );

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const max = () => el.scrollWidth - el.clientWidth;
    const pos = () => Math.abs(el.scrollLeft);
    const rtl = () => getComputedStyle(el).direction === "rtl";

    const update = () => setEdges({ prev: pos() > 2, next: pos() < max() - 2 });
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);

    let wheelLock = 0;
    const onWheel = (e: WheelEvent) => {
      if (!wheel || e.ctrlKey || max() < 2) return;
      if (Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return; // trackpad side swipe: native
      const forward = e.deltaY > 0;
      if (forward ? pos() >= max() - 2 : pos() <= 2) return; // at the end: let the page scroll
      e.preventDefault();
      const sign = (forward ? 1 : -1) * (rtl() ? -1 : 1);
      if (step === "item") {
        const now = performance.now();
        if (now < wheelLock) return;
        wheelLock = now + 420;
        el.scrollBy({ left: sign * stepPx(), behavior: "smooth" });
      } else {
        el.scrollBy({ left: sign * Math.abs(e.deltaY) * (e.deltaMode === 1 ? 40 : 1) });
      }
    };

    let drag: { x: number; left: number; moved: boolean; id: number } | null = null;
    let swallowClick = false;
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.button !== 0 || max() < 2) return;
      drag = { x: e.clientX, left: el.scrollLeft, moved: false, id: e.pointerId };
    };
    const onMove = (e: PointerEvent) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      if (!drag.moved) {
        if (Math.abs(dx) < 6) return;
        drag.moved = true;
        el.setPointerCapture(drag.id);
        el.style.scrollSnapType = "none";
        el.style.scrollBehavior = "auto";
        el.style.cursor = "grabbing";
      }
      el.scrollLeft = drag.left - dx;
    };
    const onUp = () => {
      if (!drag) return;
      const moved = drag.moved;
      if (el.hasPointerCapture(drag.id)) el.releasePointerCapture(drag.id);
      drag = null;
      if (!moved) return;
      el.style.scrollSnapType = "";
      el.style.scrollBehavior = "";
      el.style.cursor = "";
      swallowClick = true; // the click after a drag must not open a card
      setTimeout(() => (swallowClick = false), 0);
    };
    const onClick = (e: MouseEvent) => {
      if (!swallowClick) return;
      e.preventDefault();
      e.stopPropagation();
      swallowClick = false;
    };
    const noGhost = (e: DragEvent) => e.preventDefault();

    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    el.addEventListener("click", onClick, true);
    el.addEventListener("dragstart", noGhost);
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", update);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.removeEventListener("click", onClick, true);
      el.removeEventListener("dragstart", noGhost);
    };
  }, [ref, wheel, step, stepPx]);

  return { ...edges, scrollStep };
}

/** Prev/next round buttons at the row's edges; only on devices with a mouse (touch swipes natively). */
export function RowArrows({ prev, next, onStep, labels, className }: {
  prev: boolean;
  next: boolean;
  onStep: (dir: 1 | -1) => void;
  labels: { prev: string; next: string };
  className?: string;
}) {
  const btn =
    "absolute top-1/2 z-10 hidden size-10 -translate-y-1/2 place-items-center rounded-full bg-surface/90 text-ink shadow-card ring-1 ring-line backdrop-blur transition-[opacity,transform] duration-200 hover:scale-105 active:scale-95 [@media(pointer:fine)]:grid";
  const chevron = (d: string) => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="rtl:-scale-x-100">
      <path d={d} />
    </svg>
  );
  return (
    <>
      <button
        type="button"
        aria-label={labels.prev}
        onClick={() => onStep(-1)}
        tabIndex={prev ? 0 : -1}
        className={cn(btn, "start-2", !prev && "pointer-events-none opacity-0", className)}
      >
        {chevron("M15 6l-6 6 6 6")}
      </button>
      <button
        type="button"
        aria-label={labels.next}
        onClick={() => onStep(1)}
        tabIndex={next ? 0 : -1}
        className={cn(btn, "end-2", !next && "pointer-events-none opacity-0", className)}
      >
        {chevron("M9 6l6 6-6 6")}
      </button>
    </>
  );
}
