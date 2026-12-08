"use client";

import { AnimatePresence, motion } from "motion/react";
import { memo } from "react";
import { Money } from "@/components/ui/money";
import { menuDict } from "@/i18n/dictionaries/menu";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { spring } from "@/lib/motion";
import { offerNow, type MenuProduct } from "./model";
import { withOffer } from "@/lib/offers";
import { ProductImage } from "./product-image";

const PlusIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
const MinusIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
    <path d="M5 12h14" />
  </svg>
);

export type ProductCardProps = {
  product: MenuProduct;
  qty: number;
  /** Position in its row group, for the 70 ms entry stagger. */
  index: number;
  /** null in browse-only mode (no + button). */
  onIncrement: ((p: MenuProduct) => void) | null;
  onDecrement: (p: MenuProduct) => void;
  onOpen: (p: MenuProduct) => void;
};

/** Noir grid card: white photo, surface-coloured info, tag, "من X د.أ", + that morphs into a stepper. */
export const ProductCard = memo(function ProductCard({ product, qty, index, onIncrement, onDecrement, onOpen }: ProductCardProps) {
  const { locale } = useLocale();
  const t = useT(menuDict);
  const name = pick(product, "name", locale);
  const offer = offerNow(product);
  const tags = product.tags.filter((tag) => tag in TAG_KEYS).slice(0, 2);

  return (
    <motion.article
      initial={{ opacity: 0, y: 18, scale: 0.98 }}
      whileInView={{ opacity: 1, y: 0, scale: 1 }}
      viewport={{ once: true, margin: "0px 0px -24px 0px" }}
      transition={{ type: "spring", stiffness: 300, damping: 30, delay: (index % 4) * 0.07 }}
      className="group flex flex-col overflow-hidden rounded-card border border-hair bg-surface light:shadow-card"
    >
      <motion.button
        type="button"
        onClick={() => onOpen(product)}
        whileTap={{ scale: 0.97 }}
        transition={spring.press}
        aria-label={t("viewNamed", { name })}
        className="relative block aspect-square w-full overflow-hidden bg-white light:border-b light:border-line"
      >
        {offer > 0 && <span className="absolute top-2 start-2 z-[1] rounded-full bg-danger px-2 py-0.5 text-[12px] font-black text-white" data-offer dir="ltr">-{offer}%</span>}
        <ProductImage
          src={product.image}
          className="size-full"
          imgClassName="transition-transform duration-500 ease-[cubic-bezier(.2,.8,.2,1)] group-hover:scale-[1.06]"
        />
      </motion.button>
      <div className="flex flex-1 flex-col gap-1 px-2.5 pt-2 pb-2.5">
        <h3 className="line-clamp-2 min-h-[2.7em] text-[14px] leading-[1.35] font-bold">{name}</h3>
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {tags.map((tag) => (
              <span key={tag} className={tag === "seasonal" ? "rounded-full bg-tag px-[7px] py-px text-[11px] font-bold text-tag-ink" : "rounded-full bg-tag-2 px-[7px] py-px text-[11px] font-bold text-tag-2-ink"}>
                {t(TAG_KEYS[tag as keyof typeof TAG_KEYS])}
              </span>
            ))}
          </div>
        )}
        <div className="mt-auto flex min-h-11 items-center justify-between gap-1 pt-1">
          {offer > 0 ? (
            <span className="flex min-w-0 flex-col leading-tight">
              <Money fils={product.price} className="text-[11px] text-ink-4 line-through" />
              <Money fils={withOffer(product.price, offer)} from={product.sizes.length > 1} className="min-w-0 overflow-hidden text-[13px] font-bold text-danger-ink" />
            </span>
          ) : (
            <Money fils={product.price} from={product.sizes.length > 1} className="min-w-0 overflow-hidden text-[13px] font-bold text-price-warm" />
          )}
          {onIncrement && (
            <div className="relative flex h-9 items-center">
              <AnimatePresence mode="popLayout" initial={false}>
                {qty === 0 ? (
                  <motion.button
                    key="plus"
                    type="button"
                    onClick={() => onIncrement(product)}
                    aria-label={t("addNamed", { name })}
                    initial={{ scale: 0.4, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.4, opacity: 0 }}
                    whileTap={{ scale: 0.8 }}
                    transition={spring.pop}
                    className="relative grid size-9 place-items-center rounded-full bg-action text-white before:absolute before:-inset-1 before:content-['']"
                  >
                    <PlusIcon />
                  </motion.button>
                ) : (
                  <motion.div
                    key="stepper"
                    initial={{ scale: 0.4, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.4, opacity: 0 }}
                    transition={spring.pop}
                    className="flex items-center gap-0.5 rounded-full bg-action p-[3px] text-white ltr:flex-row-reverse"
                    role="group"
                    aria-label={name}
                  >
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.8 }}
                      onClick={() => onIncrement(product)}
                      aria-label={t("increase")}
                      className="relative grid size-[26px] place-items-center rounded-full bg-white/18 before:absolute before:-inset-[9px] before:content-['']"
                    >
                      <PlusIcon size={14} />
                    </motion.button>
                    <motion.span
                      key={qty}
                      initial={{ scale: 1.4 }}
                      animate={{ scale: 1 }}
                      transition={spring.pop}
                      className="tabular min-w-4 text-center text-[13px] font-bold"
                      aria-live="polite"
                    >
                      {qty}
                    </motion.span>
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.8 }}
                      onClick={() => onDecrement(product)}
                      aria-label={t("decrease")}
                      className="relative grid size-[26px] place-items-center rounded-full bg-white/18 before:absolute before:-inset-[9px] before:content-['']"
                    >
                      <MinusIcon />
                    </motion.button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
        </div>
      </div>
    </motion.article>
  );
});

export const TAG_KEYS = {
  seasonal: "tag_seasonal",
  keto: "tag_keto",
  gluten_free: "tag_gluten_free",
  sugar_free: "tag_sugar_free",
  new: "tag_new",
} as const;
