"use client";

import { X } from "@/components/ui/icons";
import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { commonDict } from "@/i18n/dictionaries/common";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { calmEase, calmMotion, springEase, tapPoint } from "@/lib/pop";

export type DialogPlacement = "center" | "bottom" | "auto" | "side";

export type DialogProps = {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  description?: ReactNode;
  /** Sticky footer (actions). */
  footer?: ReactNode;
  /**
   * center: centered modal. bottom: bottom sheet. side: full-height panel on the end side.
   * auto (default): bottom sheet below 700px, centered from 700px (CafeFlow's product sheet).
   */
  placement?: DialogPlacement;
  /** Hide the X button in the header. */
  hideClose?: boolean;
  /** Close when the backdrop is clicked. Default true. */
  dismissible?: boolean;
  className?: string;
  bodyClassName?: string;
  children?: ReactNode;
};

const placementClass: Record<DialogPlacement, string> = {
  center: "m-auto w-[min(560px,calc(100%-32px))] rounded-sheet",
  bottom: "mx-auto mb-0 mt-auto w-full max-w-[560px] rounded-t-sheet",
  auto: "mx-auto mb-0 mt-auto w-full max-w-[560px] rounded-t-sheet min-[700px]:m-auto min-[700px]:rounded-sheet",
  side: "ms-auto me-0 my-0 h-dvh max-h-dvh w-[min(480px,100%)]",
};

type Style = "grow" | "sheet" | "side";
const styleOf = (placement: DialogPlacement): Style =>
  placement === "side" ? "side" : placement === "bottom" || (placement === "auto" && window.innerWidth < 700) ? "sheet" : "grow";
/** The end side is the left in Arabic. */
const sideX = () => (document.documentElement.dir === "rtl" ? "-100%" : "100%");

/** Where the pop-up comes out of (and goes back into). */
function fromFrame(el: HTMLElement, style: Style, point: { x: number; y: number } | null): Keyframe {
  if (style === "sheet") return { transform: "translateY(100%)" };
  if (style === "side") return { transform: `translateX(${sideX()})` };
  const r = el.getBoundingClientRect();
  const dx = point ? point.x - (r.left + r.width / 2) : 0;
  const dy = point ? point.y - (r.top + r.height / 2) : 40;
  return { transform: `translate(${dx}px, ${dy}px) scale(${point ? 0.12 : 0.86})`, opacity: 0, filter: "blur(8px)" };
}

function animateIn(el: HTMLDialogElement, style: Style, point: { x: number; y: number } | null) {
  if (calmMotion()) return;
  el.style.setProperty("--px", point ? `${point.x}px` : "50%");
  el.style.setProperty("--py", point ? `${point.y}px` : "50%");
  el.animate([fromFrame(el, style, point), { opacity: 1, filter: "none", offset: 0.4 }, { transform: "none", opacity: 1, filter: "none" }], { duration: style === "grow" ? 620 : 560, easing: style === "grow" ? springEase() : calmEase() });
  // The content follows in a short cascade.
  const body = el.querySelector<HTMLElement>("[data-pop-body]");
  if (!body) return;
  const rows = body.children.length === 1 && body.firstElementChild!.children.length > 1 ? body.firstElementChild!.children : body.children;
  [...rows, ...el.querySelectorAll("[data-pop-foot] > *")].slice(0, 14).forEach((row, i) =>
    row.animate([{ opacity: 0, transform: "translateY(18px)", filter: "blur(4px)" }, { opacity: 1, transform: "none", filter: "none" }], { duration: 460, delay: 110 + i * 42, easing: calmEase(), fill: "backwards" }),
  );
}

/**
 * Plays the way out on a copy, so it also runs when the screen simply stops rendering the pop-up.
 * The copy is inert and gone in a quarter of a second.
 */
function ghostOut(el: HTMLDialogElement, style: Style, point: { x: number; y: number } | null) {
  if (calmMotion() || !el.open) return;
  const r = el.getBoundingClientRect();
  if (!r.width) return;
  const layer = document.createElement("div");
  layer.setAttribute("popover", "manual");
  layer.setAttribute("aria-hidden", "true");
  layer.inert = true;
  layer.style.cssText = "position:fixed;inset:0;margin:0;padding:0;border:0;width:100vw;height:100dvh;max-width:none;max-height:none;background:none;overflow:hidden;pointer-events:none";
  const veil = document.createElement("div");
  veil.className = "pop-veil";
  veil.style.cssText = `position:absolute;inset:0;--px:${point ? `${point.x}px` : "50%"};--py:${point ? `${point.y}px` : "50%"}`;
  const copy = document.createElement("div");
  copy.className = el.className.replace("open:flex", "flex");
  copy.style.cssText = `position:absolute;margin:0;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;max-height:none;transform:${el.style.transform}`;
  copy.innerHTML = el.innerHTML;
  copy.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
  const inputs = el.querySelectorAll<HTMLInputElement>("input, textarea, select");
  copy.querySelectorAll<HTMLInputElement>("input, textarea, select").forEach((n, i) => (n.value = inputs[i]?.value ?? ""));
  layer.append(veil, copy);
  document.body.append(layer);
  try {
    layer.showPopover();
  } catch {
    layer.remove();
    return;
  }
  const end = style === "grow" && point ? { ...fromFrame(copy, style, point), opacity: 0 } : style === "grow" ? { transform: "translateY(24px) scale(.94)", opacity: 0 } : fromFrame(copy, style, point);
  veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: "ease-in", fill: "forwards" });
  copy.animate([{}, end], { duration: 260, easing: "cubic-bezier(.5,0,.8,.4)", fill: "forwards" }).finished.finally(() => layer.remove());
}

/**
 * Modal dialog / sheet on the native <dialog> element: focus is trapped, Esc closes, the page behind
 * is inert and does not scroll. It grows out of the button that opened it and shrinks back into it;
 * sheets slide in and can be dragged down to close. `Sheet` is the same with placement="auto".
 */
export function Dialog({ open, onClose, title, description, footer, placement = "center", hideClose, dismissible = true, className, bodyClassName, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();
  const t = useT(commonDict);
  const point = useRef<{ x: number; y: number } | null>(null);
  const place = useRef(placement);
  place.current = placement;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      point.current = tapPoint();
      el.showModal();
      animateIn(el, styleOf(place.current), point.current);
    } else if (!open && el.open) {
      ghostOut(el, styleOf(place.current), point.current);
      el.close();
    }
    document.documentElement.style.overflow = open ? "hidden" : "";
  }, [open]);

  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      document.documentElement.style.overflow = "";
      if (el?.open) ghostOut(el, styleOf(place.current), point.current);
    };
  }, []);

  // Not dismissible: a tap outside is answered with a nudge instead of nothing.
  const nudge = () => ref.current?.animate([{ transform: "scale(1)" }, { transform: "scale(1.025)" }, { transform: "scale(1)" }], { duration: 260, easing: "ease-in-out" });

  useSheetDrag(ref, open && placement !== "center" && placement !== "side", onClose);

  return (
    <dialog
      ref={ref}
      aria-labelledby={title ? titleId : undefined}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={() => {
        document.documentElement.style.overflow = "";
        if (open) onClose();
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        if (dismissible) onClose();
        else nudge();
      }}
      className={cn("pop pop-edge max-h-[92dvh] flex-col overflow-hidden border border-line bg-sheet p-0 text-ink shadow-pop open:flex", placementClass[placement], className)}
    >
      {(placement === "bottom" || placement === "auto") && (
        <span data-drag className="flex h-5 shrink-0 cursor-grab touch-none items-center justify-center min-[700px]:hidden" aria-hidden>
          <span className="h-1.5 w-11 rounded-full bg-line-strong" />
        </span>
      )}
      {(title || !hideClose) && (
        <header data-drag className="flex min-h-16 shrink-0 items-center gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            {title && (
              <h2 id={titleId} className="truncate text-[17px] font-bold">
                {title}
              </h2>
            )}
            {description && (
              <p id={descId} className="mt-0.5 text-sm text-ink-2">
                {description}
              </p>
            )}
          </div>
          {!hideClose && (
            <button type="button" onClick={onClose} aria-label={t("close")} className="flex size-11 shrink-0 items-center justify-center rounded-full border border-line bg-control text-ink-2 transition-transform duration-300 hover:text-ink active:scale-90">
              <X className="size-5" aria-hidden />
            </button>
          )}
        </header>
      )}
      <div data-pop-body className={cn("min-h-0 flex-1 overflow-y-auto px-4 py-3.5", bodyClassName)}>
        {children}
      </div>
      {footer && (
        <footer data-pop-foot className="flex shrink-0 items-center gap-2.5 border-t border-line bg-sheet px-4 py-3">
          {footer}
        </footer>
      )}
    </dialog>
  );
}

/** Drag a sheet by its handle or title: it follows the finger, resists upwards, and closes past a third. */
function useSheetDrag(ref: React.RefObject<HTMLDialogElement | null>, on: boolean, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const el = ref.current;
    if (!el || !on) return;
    let start: { y: number; at: number } | null = null;
    let dy = 0;
    const down = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      if (window.innerWidth >= 700 || !target.closest("[data-drag]") || target.closest("button, input, a")) return;
      start = { y: e.clientY, at: e.timeStamp };
      dy = 0;
      el.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!start) return;
      const d = e.clientY - start.y;
      dy = d > 0 ? d : d / 6;
      el.style.transform = `translateY(${dy}px)`;
    };
    const up = (e: PointerEvent) => {
      if (!start) return;
      const fast = dy / Math.max(1, e.timeStamp - start.at) > 0.6;
      start = null;
      if (dy > el.offsetHeight / 3 || (fast && dy > 40)) return close.current();
      const from = el.style.transform;
      el.style.transform = "";
      if (dy) el.animate([{ transform: from }, { transform: "none" }], { duration: 420, easing: springEase() });
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    return () => {
      el.style.transform = "";
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
  }, [ref, on]);
}

/** Bottom sheet on phones, centered dialog from 700px. */
export function Sheet(props: Omit<DialogProps, "placement"> & { placement?: DialogPlacement }) {
  return <Dialog placement="auto" {...props} />;
}
