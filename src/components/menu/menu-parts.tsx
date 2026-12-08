"use client";

import { AnimatePresence, motion } from "motion/react";
import { forwardRef, useEffect, useRef, type ReactNode } from "react";
import { CarFront, ShoppingBag } from "@/components/ui/icons";
import { LocaleToggle } from "@/components/ui/locale-toggle";
import { Money } from "@/components/ui/money";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { menuDict } from "@/i18n/dictionaries/menu";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { offerNow, type MenuCategory, type MenuProduct } from "./model";
import { withOffer } from "@/lib/offers";
import { ProductImage } from "./product-image";
import styles from "./menu.module.css";
import { RowArrows, useRowScroll } from "./use-row-scroll";

/** Header: logo, then (table pill | branch picker), extra actions, the ENGLISH toggle and the theme toggle. */
export function MenuHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="flex items-center justify-between gap-2 px-4 pt-[max(16px,env(safe-area-inset-top))] pb-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/cafeflow-icon-512.png" alt="CafeFlow" className="size-11 shrink-0 rounded-[10px]" />
      <div className="flex min-w-0 items-center gap-2">
        {children}
        <LocaleToggle />
        <ThemeToggle />
      </div>
    </header>
  );
}

/** Header pill of the drive-thru (or of ordering ahead, `pickup`). */
export function DrivePill({ pickup = false }: { pickup?: boolean }) {
  const t = useT(menuDict);
  return (
    <span className="flex items-center gap-1.5 rounded-full bg-info-soft px-3 py-1.5 text-[12px] font-bold whitespace-nowrap text-info-ink">
      {pickup ? <ShoppingBag className="size-4" aria-hidden /> : <CarFront className="size-4" aria-hidden />}
      {t(pickup ? "pickup" : "drive")}
    </span>
  );
}

export function TablePill({ label }: { label: string }) {
  const t = useT(menuDict);
  return (
    <span className="rounded-full border border-line-strong px-3 py-1.5 text-[12px] whitespace-nowrap text-ink-2">{t("tableLabel", { label })}</span>
  );
}

export function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useT(menuDict);
  return (
    <div className="mx-4 mt-3.5 flex h-[46px] items-center gap-2.5 rounded-[12px] border border-hair bg-field px-3.5 focus-within:border-line-strong">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="shrink-0 text-ink-4" aria-hidden>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input
        type="search"
        enterKeyHint="search"
        aria-label={t("searchLabel")}
        placeholder={t("searchPlaceholder")}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-full min-w-0 flex-1 bg-transparent text-[16px] font-medium text-ink outline-none placeholder:text-ink-3 [&::-webkit-search-cancel-button]:hidden"
      />
      <AnimatePresence>
        {value && (
          <motion.button
            type="button"
            initial={{ scale: 0.5, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.5, opacity: 0 }}
            onClick={() => onChange("")}
            aria-label={t("clearSearch")}
            className="-me-2 grid size-11 place-items-center text-ink-3"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Playful stories row: round category bubbles; the active one has a breathing orange ring. */
export function StoriesRow({ categories, active, onPick }: { categories: MenuCategory[]; active: number | null; onPick: (id: number) => void }) {
  const { locale } = useLocale();
  const t = useT(menuDict);
  const rowRef = useRef<HTMLDivElement>(null);
  useCenterActive(rowRef, active);
  const row = useRowScroll(rowRef, { wheel: true });
  return (
    <div className="relative">
    <nav aria-label={t("categories")} ref={rowRef} className="no-scrollbar flex gap-3.5 overflow-x-auto px-4 pt-4 pb-1">
      {categories.map((c) => {
        const image = c.image ?? c.products.find((p) => p.image)?.image ?? null;
        const on = c.id === active;
        return (
          <motion.button
            key={c.id}
            type="button"
            data-active={on || undefined}
            whileTap={{ scale: 0.9 }}
            transition={spring.pop}
            onClick={() => onPick(c.id)}
            className="flex w-[70px] shrink-0 flex-col items-center gap-1.5"
          >
            <span className={cn("block rounded-full border-[2.5px] p-[3px] transition-colors duration-300", on ? cn("border-season", styles.breathe) : "border-line-3")}>
              <ProductImage src={image} className="size-[58px] rounded-full" />
            </span>
            <span className={cn("line-clamp-2 text-center text-[11px] leading-tight", on ? "text-ink" : "text-price")}>{pick(c, "name", locale)}</span>
          </motion.button>
        );
      })}
    </nav>
    <RowArrows prev={row.prev} next={row.next} onStep={row.scrollStep} labels={{ prev: t("scrollPrev"), next: t("scrollNext") }} />
    </div>
  );
}

/**
 * A category's featured items, all in view (no sideways scrolling): wide tiles with the photo on one side and
 * the name, a line about it and the price on the other, each marked «مميز». The rest of the category follows.
 */
export function FeaturedGrid({ products, onOpen, canOrder }: { products: MenuProduct[]; onOpen: (p: MenuProduct) => void; canOrder: boolean }) {
  const { locale } = useLocale();
  const t = useT(menuDict);
  if (!products.length) return null;
  return (
    <div className="mb-3 grid grid-cols-1 gap-2.5 min-[700px]:grid-cols-2 min-[1000px]:grid-cols-3" data-featured-row>
      {products.map((p, i) => {
        const desc = pick({ nameAr: p.descAr ?? "", nameEn: p.descEn ?? "" }, "name", locale);
        return (
          <motion.button
            key={p.id}
            type="button"
            onClick={() => onOpen(p)}
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 260, damping: 28, delay: Math.min(i, 5) * 0.05 }}
            whileTap={{ scale: 0.98 }}
            className="relative flex h-[150px] overflow-hidden rounded-[20px] border-2 border-season/70 bg-surface text-start light:shadow-card"
          >
            <ProductImage src={p.image} eager={i < 2} className="h-full w-[42%] shrink-0 bg-white" />
            {offerNow(p) > 0 && <span className="absolute top-2 start-2 rounded-full bg-danger px-2 py-0.5 text-[12px] font-black text-white" data-offer dir="ltr">-{offerNow(p)}%</span>}
            <div className="flex min-w-0 flex-1 flex-col px-3.5 py-3">
              <span className="self-start rounded-full bg-season px-2 py-0.5 text-[11px] font-bold text-white">★ {t("featuredTag")}</span>
              <p className="mt-1.5 line-clamp-2 text-[16px] leading-snug font-bold">{pick(p, "name", locale)}</p>
              {desc && <p className="mt-0.5 line-clamp-1 text-[12px] text-ink-3">{desc}</p>}
              <div className="mt-auto flex items-center justify-between gap-2">
                {offerNow(p) > 0 ? (
                  <span className="flex items-baseline gap-1.5">
                    <Money fils={withOffer(p.price, offerNow(p))} from={p.sizes.length > 1} className="text-[14px] font-bold text-danger-ink" />
                    <Money fils={p.price} className="text-[11px] text-ink-4 line-through" />
                  </span>
                ) : (
                  <Money fils={p.price} from={p.sizes.length > 1} className="text-[14px] text-price" />
                )}
                <span className="rounded-full bg-action px-3 py-1 text-[12px] font-semibold text-white">{canOrder ? t("orderIt") : t("view")}</span>
              </div>
            </div>
          </motion.button>
        );
      })}
    </div>
  );
}

/** Sticky category chips; the active one is filled burnt orange and kept in view. */
export const CategoryChips = forwardRef<HTMLElement, { categories: MenuCategory[]; active: number | null; onPick: (id: number) => void }>(function CategoryChips(
  { categories, active, onPick },
  ref,
) {
  const { locale } = useLocale();
  const t = useT(menuDict);
  const rowRef = useRef<HTMLDivElement>(null);
  useCenterActive(rowRef, active);
  // no wheel mapping here: the bar is sticky, so the wheel over it must keep scrolling the page
  const row = useRowScroll(rowRef);
  return (
    <nav
      ref={ref}
      aria-label={t("categories")}
      className="sticky top-0 z-20 mt-3 border-b border-hair bg-bg shadow-sticky"
    >
      <div ref={rowRef} className="no-scrollbar flex gap-2 overflow-x-auto px-4 py-2.5">
        {categories.map((c) => {
          const on = c.id === active;
          return (
            <motion.button
              key={c.id}
              type="button"
              data-active={on || undefined}
              aria-current={on ? "true" : undefined}
              whileTap={{ scale: 0.94 }}
              transition={spring.press}
              onClick={() => onPick(c.id)}
              className={cn(
                "h-11 shrink-0 rounded-full border px-4 text-[14px] font-semibold whitespace-nowrap transition-colors duration-250",
                on ? "border-season bg-season text-white" : "border-line-3 bg-transparent text-ink-soft hover:border-line-hover",
              )}
            >
              {pick(c, "name", locale)}
            </motion.button>
          );
        })}
      </div>
      <RowArrows prev={row.prev} next={row.next} onStep={row.scrollStep} labels={{ prev: t("scrollPrev"), next: t("scrollNext") }} className="size-9" />
    </nav>
  );
});

/** Keeps the active item of a horizontal scroller centred (physical delta, so RTL works). */
function useCenterActive(rowRef: React.RefObject<HTMLDivElement | HTMLElement | null>, active: number | null) {
  useEffect(() => {
    const row = rowRef.current;
    const el = row?.querySelector<HTMLElement>("[data-active]");
    if (!row || !el) return;
    const r = row.getBoundingClientRect();
    const e = el.getBoundingClientRect();
    const delta = e.left + e.width / 2 - (r.left + r.width / 2);
    if (Math.abs(delta) > 8) row.scrollBy({ left: delta, behavior: "smooth" });
  }, [active, rowRef]);
}

/** Noir floating cart bar: springs up, count bumps on every change, pulses a ring after an add. */
export function CartBar({ count, total, ringTick, onOpen }: { count: number; total: number; ringTick: number; onOpen: () => void }) {
  const t = useT(menuDict);
  return (
    <AnimatePresence>
      {count > 0 && (
        <motion.div
          key="cartbar"
          className="fixed inset-x-4 bottom-[max(18px,env(safe-area-inset-bottom))] z-40 mx-auto max-w-[560px]"
          initial={{ y: "160%" }}
          animate={{ y: 0 }}
          exit={{ y: "160%" }}
          transition={{ type: "spring", stiffness: 380, damping: 24 }}
        >
          {ringTick > 0 && (
            <motion.span
              key={ringTick}
              aria-hidden
              className="pointer-events-none absolute inset-0 rounded-full border-2 border-action"
              initial={{ scale: 1, opacity: 0.8 }}
              animate={{ scale: 1.12, opacity: 0 }}
              transition={{ duration: 0.7, ease: "easeOut" }}
            />
          )}
          <motion.button
            type="button"
            onClick={onOpen}
            whileTap={{ scale: 0.97 }}
            transition={spring.press}
            className="flex h-14 w-full items-center justify-between gap-3 rounded-full bg-action px-5 text-white shadow-[0_10px_30px_rgba(14,122,67,.35)] hover:brightness-110"
          >
            <span className="flex items-center gap-2.5 text-[15px] font-bold">
              <motion.span
                key={count}
                initial={{ scale: 1 }}
                animate={{ scale: [1, 1.35, 1] }}
                transition={{ duration: 0.4, ease: [0.3, 1.6, 0.5, 1] }}
                className="tabular grid size-[26px] place-items-center rounded-full bg-white text-[13px] font-bold text-action"
                aria-label={t("cartCount", { count })}
              >
                {count}
              </motion.span>
              {t("viewOrder")}
            </span>
            <Money fils={total} className="text-[15px] font-bold" />
          </motion.button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** When the cart is empty but the table has an open order: a pill that opens the tracking screen. */
export function TrackPill({ number, label, onOpen, big = false }: { number: number; label: string; onOpen: () => void; /** drive-thru: the number is what matters */ big?: boolean }) {
  const t = useT(menuDict);
  return (
    <motion.div
      className="fixed inset-x-4 bottom-[max(18px,env(safe-area-inset-bottom))] z-40 mx-auto max-w-[560px]"
      initial={{ y: "160%" }}
      animate={{ y: 0 }}
      exit={{ y: "160%" }}
      transition={{ type: "spring", stiffness: 380, damping: 24 }}
    >
      <motion.button
        type="button"
        onClick={onOpen}
        whileTap={{ scale: 0.97 }}
        className="flex h-14 w-full items-center justify-between gap-3 rounded-full border border-season-line bg-season-surface px-5 text-ink shadow-bar"
      >
        <span className="flex items-center gap-2.5 text-[15px] font-bold">
          <span className="relative grid size-3 place-items-center" aria-hidden>
            <span className={cn("absolute inset-0 rounded-full bg-season", styles.pulseRing)} />
            <span className="relative size-2.5 rounded-full bg-season" />
          </span>
          {t("trackOrder")}
        </span>
        <span className="text-[13px] text-season-ink">
          {big ? <b className="tabular me-1.5 text-[20px] font-black">{number}</b> : `#${number} · `}
          {label}
        </span>
      </motion.button>
    </motion.div>
  );
}
