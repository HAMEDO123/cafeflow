"use client";

import { Check, ChevronLeft, ChevronRight, Search } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { commonDict } from "@/i18n/dictionaries/common";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { calmMotion, springEase } from "@/lib/pop";

/**
 * Every <select>, date and time field on the site opens our own animated pop-up instead of the
 * browser's. The real field stays in place (labels, forms and the keyboard work as before); picking
 * sets its value and fires its change event. Phones keep their native pickers, which are better there.
 */
type Field = { kind: "select"; el: HTMLSelectElement } | { kind: "date" | "time"; el: HTMLInputElement };

function setValue(el: HTMLSelectElement | HTMLInputElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

const fieldOf = (target: EventTarget | null): Field | null => {
  const el = (target as HTMLElement | null)?.closest?.("select, input[type=date], input[type=time]") as HTMLSelectElement | HTMLInputElement | null;
  if (!el || el.disabled || el.dataset.native !== undefined) return null;
  if (el instanceof HTMLSelectElement) return el.multiple || el.size > 1 ? null : { kind: "select", el };
  return el.readOnly ? null : { kind: el.type as "date" | "time", el };
};

export function PopFields() {
  const [field, setField] = useState<Field | null>(null);
  const close = useCallback(() => setField(null), []);

  useEffect(() => {
    const fine = window.matchMedia("(pointer: fine)");
    const open = (e: Event, f: Field) => {
      e.preventDefault();
      f.el.focus({ preventScroll: true });
      setField((cur) => (cur?.el === f.el ? null : f));
    };
    const onDown = (e: MouseEvent) => {
      if (!fine.matches || e.button !== 0) return;
      const f = fieldOf(e.target);
      if (f) open(e, f);
    };
    // Chrome opens its own calendar from the little icon on click.
    const onClick = (e: MouseEvent) => {
      if (fine.matches && fieldOf(e.target)?.kind === "date") e.preventDefault();
    };
    const onKey = (e: KeyboardEvent) => {
      const f = fieldOf(e.target);
      if (!f || !fine.matches) return;
      if (e.key === "Enter" && f.kind !== "select") return;
      if (e.key === " " || e.key === "Enter" || (e.altKey && e.key === "ArrowDown")) open(e, f);
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, []);

  if (!field) return null;
  return (
    <Anchored key={fieldKey(field)} anchor={field.el} onClose={close} width={field.kind === "date" ? 312 : field.kind === "time" ? 232 : undefined}>
      {field.kind === "select" ? <Options el={field.el} onClose={close} /> : field.kind === "date" ? <Calendar el={field.el} onClose={close} /> : <Clock el={field.el} onClose={close} />}
    </Anchored>
  );
}

let ids = 0;
const keys = new WeakMap<Element, number>();
const fieldKey = (f: Field) => {
  if (!keys.has(f.el)) keys.set(f.el, ++ids);
  return keys.get(f.el);
};

/** A floating panel in the top layer that unfolds from its field, above or below it. */
export function Anchored({ anchor, onClose, width, children }: { anchor: HTMLElement; onClose: () => void; width?: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const closing = useRef(false);

  const leave = useCallback(() => {
    const el = ref.current;
    if (closing.current) return;
    closing.current = true;
    if (!el || calmMotion()) return onClose();
    el.animate([{}, { opacity: 0, transform: "scaleY(.7) scaleX(.97)", filter: "blur(4px)" }], { duration: 150, easing: "ease-in", fill: "forwards" }).finished.finally(onClose);
  }, [onClose]);

  useLayoutEffect(() => {
    const el = ref.current!;
    el.showPopover();
    const place = () => {
      const a = anchor.getBoundingClientRect();
      const w = width ?? Math.max(a.width, 190);
      el.style.width = `${w}px`;
      const h = el.offsetHeight;
      const below = window.innerHeight - a.bottom - 14;
      const up = below < h && a.top > below;
      const x = Math.min(Math.max(10, document.documentElement.dir === "rtl" ? a.right - w : a.left), window.innerWidth - w - 10);
      el.style.left = `${x}px`;
      el.style.top = up ? `${Math.max(10, a.top - h - 8)}px` : `${a.bottom + 8}px`;
      el.style.transformOrigin = `${a.left + a.width / 2 - x}px ${up ? "100%" : "0%"}`;
      return up;
    };
    const up = place();
    if (!calmMotion()) el.animate([{ opacity: 0, transform: `translateY(${up ? 10 : -10}px) scale(.9, .35)`, filter: "blur(6px)" }, { opacity: 1, filter: "none", offset: 0.4 }, { opacity: 1, transform: "none", filter: "none" }], { duration: 480, easing: springEase() });
    const outside = (e: Event) => !el.contains(e.target as Node) && !anchor.contains(e.target as Node) && leave();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && e.key !== "Tab") return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
      }
      leave();
    };
    const scroll = (e: Event) => !el.contains(e.target as Node) && leave();
    document.addEventListener("mousedown", outside, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", leave);
    return () => {
      document.removeEventListener("mousedown", outside, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", leave);
      anchor.focus({ preventScroll: true });
    };
  }, [anchor, leave, width]);

  return (
    // Inside an open modal the rest of the page is inert: the panel must live in that dialog.
    <PortalTo node={(anchor.closest("dialog") as HTMLElement | null) ?? document.body}>
      <div ref={ref} popover="manual" className="popover" data-popover onClick={(e) => e.stopPropagation()}>
        <LeaveCtx value={leave}>{children}</LeaveCtx>
      </div>
    </PortalTo>
  );
}

import { createContext, useContext } from "react";
import { createPortal } from "react-dom";
const Leave = createContext<() => void>(() => {});
const LeaveCtx = ({ value, children }: { value: () => void; children: ReactNode }) => <Leave.Provider value={value}>{children}</Leave.Provider>;
const PortalTo = ({ node, children }: { node: HTMLElement; children: ReactNode }) => createPortal(children, node);

const norm = (s: string) => s.toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").trim();

function Options({ el }: { el: HTMLSelectElement; onClose: () => void }) {
  const t = useT(commonDict);
  const leave = useContext(Leave);
  const all = useMemo(() => [...el.options].map((o) => ({ value: o.value, label: o.text, disabled: o.disabled, group: o.parentElement instanceof HTMLOptGroupElement ? o.parentElement.label : null })), [el]);
  const [q, setQ] = useState("");
  const list = q ? all.filter((o) => norm(o.label).includes(norm(q))) : all;
  const [at, setAt] = useState(() => Math.max(0, all.findIndex((o) => o.value === el.value)));
  const box = useRef<HTMLDivElement>(null);
  const search = all.length > 9;

  const pick = (value: string) => {
    if (value !== el.value) setValue(el, value);
    leave();
  };
  useEffect(() => {
    void box.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setAt((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % Math.max(1, list.length));
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        const o = list[at];
        if (o && !o.disabled) pick(o.value);
      } else if (!search && e.key.length === 1 && e.key !== " ") {
        const i = list.findIndex((o) => norm(o.label).startsWith(norm(e.key)));
        if (i >= 0) setAt(i);
      }
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  });

  return (
    <>
      {search && (
        <label className="mb-1.5 flex h-10 items-center gap-2 rounded-xl bg-control px-3 text-ink-3" data-row>
          <Search className="size-4 shrink-0" aria-hidden />
          <input
            autoFocus
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setAt(0);
            }}
            placeholder={t("search")}
            className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none"
          />
        </label>
      )}
      <div ref={box} role="listbox" className="max-h-[min(320px,48vh)] overflow-y-auto overscroll-contain">
        {list.map((o, i) => {
          const on = o.value === el.value;
          return (
            <div key={o.value + i}>
              {o.group && o.group !== list[i - 1]?.group && <p className="px-3 pt-2 pb-1 text-[11px] font-bold text-ink-4">{o.group}</p>}
              <div
                role="option"
                aria-selected={on}
                data-row
                data-i={i}
                data-option={o.value}
                style={{ ["--n" as string]: i }}
                onMouseEnter={() => setAt(i)}
                onClick={() => !o.disabled && pick(o.value)}
                className={cn("relative flex min-h-11 cursor-pointer items-center gap-2 rounded-xl px-3 text-[15px]", on ? "font-bold" : "", o.disabled && "opacity-40")}
              >
                {at === i && <motion.span layoutId="pop-option" transition={{ type: "spring", stiffness: 620, damping: 42 }} className="absolute inset-0 rounded-xl bg-season-soft" />}
                <span className={cn("relative min-w-0 flex-1 truncate", at === i && "text-season-ink")}>{o.label}</span>
                {on && (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="relative shrink-0 text-season-ink" aria-hidden>
                    <path className="draw-check" d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                )}
              </div>
            </div>
          );
        })}
        {list.length === 0 && <p className="px-3 py-5 text-center text-sm text-ink-3">{t("noResults")}</p>}
      </div>
    </>
  );
}

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

function Calendar({ el }: { el: HTMLInputElement; onClose: () => void }) {
  const t = useT(commonDict);
  const { locale, dir } = useLocale();
  const leave = useContext(Leave);
  const now = new Date(Date.now() + 3 * 3600_000);
  const today = now.toISOString().slice(0, 10);
  const value = el.value;
  const base = value || (el.min && el.min > today ? el.min : today);
  const [ym, setYm] = useState({ y: Number(base.slice(0, 4)), m: Number(base.slice(5, 7)) - 1, way: 0 });
  const go = (n: number) =>
    setYm((c) => {
      const d = new Date(Date.UTC(c.y, c.m + n, 1));
      return { y: d.getUTCFullYear(), m: d.getUTCMonth(), way: n };
    });
  const tag = locale === "ar" ? "ar-JO-u-nu-latn" : "en-GB";
  const title = new Intl.DateTimeFormat(tag, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(ym.y, ym.m, 1)));
  const week = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(tag, { weekday: "narrow", timeZone: "UTC" }).format(new Date(Date.UTC(2023, 0, 1 + i))));
  const lead = new Date(Date.UTC(ym.y, ym.m, 1)).getUTCDay();
  const days = new Date(Date.UTC(ym.y, ym.m + 1, 0)).getUTCDate();
  const off = (d: string) => (!!el.min && d < el.min) || (!!el.max && d > el.max);
  const pick = (d: string) => {
    setValue(el, d);
    leave();
  };
  const step = dir === "rtl" ? -1 : 1;
  return (
    <div className="p-1.5" data-calendar>
      <div className="mb-2 flex items-center gap-1" data-row>
        <p className="flex-1 ps-2 text-[15px] font-bold">
          <AnimatePresence mode="wait" initial={false}>
            <motion.span key={title} className="inline-block" initial={{ opacity: 0, y: ym.way * 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: ym.way * -10 }} transition={{ duration: 0.16 }}>
              {title}
            </motion.span>
          </AnimatePresence>
        </p>
        <button type="button" onClick={() => go(-1)} aria-label={t("prevMonth")} className="grid size-10 place-items-center rounded-full text-ink-2 hover:bg-control hover:text-ink">
          <ChevronRight className="size-5 ltr:rotate-180" aria-hidden />
        </button>
        <button type="button" onClick={() => go(1)} aria-label={t("nextMonth")} className="grid size-10 place-items-center rounded-full text-ink-2 hover:bg-control hover:text-ink">
          <ChevronLeft className="size-5 ltr:rotate-180" aria-hidden />
        </button>
      </div>
      <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-ink-4">
        {week.map((w, i) => (
          <span key={i} className="pb-1">
            {w}
          </span>
        ))}
      </div>
      <div className="relative h-[246px] overflow-hidden">
        <AnimatePresence mode="popLayout" initial={false} custom={ym.way}>
          <motion.div key={`${ym.y}-${ym.m}`} className="absolute inset-x-0 grid grid-cols-7 gap-y-0.5" initial={{ x: ym.way * step * 70, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: ym.way * step * -70, opacity: 0 }} transition={{ type: "spring", stiffness: 380, damping: 34 }}>
            {Array.from({ length: lead }, (_, i) => (
              <span key={`b${i}`} />
            ))}
            {Array.from({ length: days }, (_, i) => {
              const d = iso(ym.y, ym.m, i + 1);
              const on = d === value;
              return (
                <button
                  key={d}
                  type="button"
                  data-day={d}
                  disabled={off(d)}
                  onClick={() => pick(d)}
                  className={cn("group/day relative mx-auto grid size-10 place-items-center rounded-full text-sm font-semibold tabular transition-transform duration-200 hover:scale-110 active:scale-90 disabled:pointer-events-none disabled:opacity-25", on ? "text-white" : d === today ? "text-season-ink" : "text-ink")}
                >
                  <span className={cn("absolute inset-0 rounded-full transition-all duration-300", on ? "scale-100 bg-season shadow-[0_6px_18px_-4px_var(--color-season)]" : "scale-50 bg-control opacity-0 group-hover/day:scale-100 group-hover/day:opacity-100", d === today && !on && "scale-100 border-[1.5px] border-season bg-transparent opacity-100")} aria-hidden />
                  <span className="relative">{i + 1}</span>
                </button>
              );
            })}
          </motion.div>
        </AnimatePresence>
      </div>
      <div className="mt-1 flex justify-between border-t border-line pt-1.5" data-row style={{ ["--n" as string]: 6 }}>
        <button type="button" disabled={off(today)} onClick={() => pick(today)} className="min-h-9 rounded-full px-3 text-sm font-bold text-season-ink hover:bg-season-soft disabled:opacity-30">
          {t("today")}
        </button>
        {!el.required && el.value && (
          <button type="button" onClick={() => pick("")} className="min-h-9 rounded-full px-3 text-sm text-ink-3 hover:bg-control hover:text-ink">
            {t("clear")}
          </button>
        )}
      </div>
    </div>
  );
}

/** Two wheels (hours, minutes) that snap; the middle row is the choice. */
function Clock({ el }: { el: HTMLInputElement; onClose: () => void }) {
  const t = useT(commonDict);
  const leave = useContext(Leave);
  const [h, setH] = useState(() => Number(el.value.slice(0, 2)) || (el.value ? 0 : 8));
  const [m, setM] = useState(() => Math.round((Number(el.value.slice(3, 5)) || 0) / 5) * 5 % 60);
  return (
    <div className="p-1.5" data-clock>
      <div className="relative flex justify-center gap-2" dir="ltr" data-row>
        <span className="pointer-events-none absolute inset-x-2 top-1/2 h-11 -translate-y-1/2 rounded-xl bg-season-soft" aria-hidden />
        <Wheel values={Array.from({ length: 24 }, (_, i) => i)} value={h} onChange={setH} />
        <span className="relative self-center text-xl font-bold">:</span>
        <Wheel values={Array.from({ length: 12 }, (_, i) => i * 5)} value={m} onChange={setM} />
      </div>
      <button
        type="button"
        data-action="set-time"
        onClick={() => {
          setValue(el, `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
          leave();
        }}
        className="btn-live mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-action text-[15px] font-bold text-white"
      >
        <Check className="size-4" aria-hidden />
        {t("done")}
      </button>
    </div>
  );
}

const ROW = 44;
function Wheel({ values, value, onChange }: { values: number[]; value: number; onChange: (v: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const index = values.indexOf(value);
  const [pos, setPos] = useState(index * ROW);
  useLayoutEffect(() => {
    ref.current!.scrollTop = index * ROW;
    // only where it starts: after that the wheel leads
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      ref={ref}
      onScroll={(e) => {
        const y = e.currentTarget.scrollTop;
        setPos(y);
        const v = values[Math.round(y / ROW)];
        if (v !== undefined && v !== value) onChange(v);
      }}
      className="no-scrollbar relative h-[220px] w-20 snap-y snap-mandatory overflow-y-auto overscroll-contain py-[88px] [mask-image:linear-gradient(transparent,#000_35%,#000_65%,transparent)]"
      tabIndex={0}
      role="listbox"
    >
      {values.map((v, i) => {
        const d = (i * ROW - pos) / ROW;
        return (
          <button
            key={v}
            type="button"
            role="option"
            aria-selected={v === value}
            onClick={() => ref.current!.scrollTo({ top: i * ROW, behavior: "smooth" })}
            className="tabular grid h-11 w-full snap-center place-items-center text-xl font-bold"
            style={{ transform: `perspective(300px) rotateX(${Math.max(-70, Math.min(70, d * -22))}deg) scale(${Math.max(0.7, 1 - Math.abs(d) * 0.1)})`, opacity: Math.max(0.15, 1 - Math.abs(d) * 0.35) }}
          >
            {String(v).padStart(2, "0")}
          </button>
        );
      })}
    </div>
  );
}

/** Our own tooltip for anything with a title, after a short rest of the pointer. */
export function Tips() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tip = ref.current!;
    let host: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hide = () => {
      clearTimeout(timer);
      if (host) {
        host.setAttribute("title", host.dataset.tip ?? "");
        delete host.dataset.tip;
      }
      host = null;
      if (tip.matches(":popover-open")) tip.hidePopover();
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const el = (e.target as HTMLElement | null)?.closest?.<HTMLElement>("[title], [data-tip]") ?? null;
      if (el === host) return;
      hide();
      const text = el?.getAttribute("title");
      if (!el || !text || el.tagName === "IFRAME") return;
      host = el;
      el.dataset.tip = text;
      el.removeAttribute("title"); // the browser's own stays away meanwhile
      timer = setTimeout(() => {
        if (!el.isConnected) return hide();
        tip.textContent = text;
        tip.showPopover();
        const a = el.getBoundingClientRect();
        const x = Math.min(Math.max(8, a.left + a.width / 2 - tip.offsetWidth / 2), window.innerWidth - tip.offsetWidth - 8);
        const up = a.top > 46;
        tip.style.left = `${x}px`;
        tip.style.top = `${up ? a.top - tip.offsetHeight - 8 : a.bottom + 8}px`;
        if (!calmMotion()) tip.animate([{ opacity: 0, transform: `translateY(${up ? 8 : -8}px) scale(.7)` }, { opacity: 1, transform: "none" }], { duration: 360, easing: springEase() });
      }, 380);
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerdown", hide, true);
    window.addEventListener("scroll", hide, true);
    return () => {
      hide();
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerdown", hide, true);
      window.removeEventListener("scroll", hide, true);
    };
  }, []);
  return <div ref={ref} popover="manual" role="tooltip" className="tip" />;
}

/** Buttons: a light follows the pointer and a wave starts where it is pressed. Cards marked .lean tilt. */
export function LiveSurfaces() {
  useEffect(() => {
    let leaning: HTMLElement | null = null;
    const rest = () => {
      if (!leaning) return;
      delete leaning.dataset.on;
      leaning.style.removeProperty("--rx");
      leaning.style.removeProperty("--ry");
      leaning = null;
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const target = e.target as HTMLElement | null;
      const btn = target?.closest?.<HTMLElement>(".btn-live");
      if (btn) {
        const r = btn.getBoundingClientRect();
        btn.style.setProperty("--mx", `${e.clientX - r.left}px`);
        btn.style.setProperty("--my", `${e.clientY - r.top}px`);
      }
      const card = target?.closest?.<HTMLElement>(".lean") ?? null;
      if (card !== leaning) rest();
      if (card && !calmMotion()) {
        const r = card.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width;
        const y = (e.clientY - r.top) / r.height;
        leaning = card;
        card.dataset.on = "";
        card.style.setProperty("--mx", `${x * 100}%`);
        card.style.setProperty("--my", `${y * 100}%`);
        card.style.setProperty("--ry", `${(x - 0.5) * 9}deg`);
        card.style.setProperty("--rx", `${(0.5 - y) * 9}deg`);
      }
    };
    const down = (e: PointerEvent) => {
      const btn = (e.target as HTMLElement | null)?.closest?.<HTMLButtonElement>(".btn-live");
      if (!btn || btn.disabled || calmMotion()) return;
      const r = btn.getBoundingClientRect();
      const s = document.createElement("span");
      const size = Math.hypot(r.width, r.height) * 2;
      s.className = "btn-wave";
      s.style.cssText = `left:${e.clientX - r.left}px;top:${e.clientY - r.top}px;width:${size}px;height:${size}px`;
      btn.append(s);
      s.addEventListener("animationend", () => s.remove());
    };
    document.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerdown", down, { passive: true });
    document.addEventListener("pointerleave", rest);
    return () => {
      rest();
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerleave", rest);
    };
  }, []);
  return null;
}
