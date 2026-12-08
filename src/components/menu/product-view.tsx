"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Money } from "@/components/ui/money";
import { menuDict } from "@/i18n/dictionaries/menu";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { formatAmount } from "@/lib/money";
import { spring } from "@/lib/motion";
import { OptionPill, SegmentedControl, ToggleSwitch } from "./controls";
import { defaultSelection, groupBounds, invalidGroupIndex, isSelectionValid, offerNow, unitPrice, type MenuOptionGroup, type MenuProduct, type Selection } from "./model";
import { withOffer } from "@/lib/offers";
import { TAG_KEYS } from "./product-card";
import { ProductImage } from "./product-image";
import { useBackClose, useScrollLock } from "./use-back-close";

type Props = {
  product: MenuProduct | null;
  onClose: () => void;
  /** null in browse-only mode. Called after the check-mark animation. */
  onAdd: ((product: MenuProduct, selection: Selection, qty: number, note: string) => void) | null;
};

/** Immersive full-screen product view. */
export function ProductView({ product, onClose, onAdd }: Props) {
  useBackClose(!!product, onClose, "product");
  useScrollLock(!!product);
  return (
    <AnimatePresence>
      {product && <ProductViewBody key={product.id} product={product} onClose={onClose} onAdd={onAdd} />}
    </AnimatePresence>
  );
}

function ProductViewBody({ product, onClose, onAdd }: { product: MenuProduct } & Omit<Props, "product">) {
  const { locale } = useLocale();
  const t = useT(menuDict);
  const [selection, setSelection] = useState<Selection>(() => defaultSelection(product));
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState("");
  const [added, setAdded] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [maxHint, setMaxHint] = useState<number | null>(null);
  const groupRefs = useRef<(HTMLElement | null)[]>([]);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(closeTimer.current), []);

  const price = useMemo(() => unitPrice(product, selection), [product, selection]);
  const valid = isSelectionValid(product, selection);
  const name = pick(product, "name", locale);
  const desc = pick(product, "desc", locale);
  const badIndex = showErrors ? invalidGroupIndex(product, selection) : -1;

  const toggleOption = (group: MenuOptionGroup, optionId: number) => {
    const { max } = groupBounds(group);
    setSelection((sel) => {
      const inGroup = new Set(group.options.map((o) => o.id));
      const chosen = sel.optionIds.filter((id) => inGroup.has(id));
      const others = sel.optionIds.filter((id) => !inGroup.has(id));
      if (chosen.includes(optionId)) {
        // Single required groups keep their choice; everything else can be unticked.
        if (max === 1 && group.required) return sel;
        return { ...sel, optionIds: [...others, ...chosen.filter((id) => id !== optionId)] };
      }
      if (max === 1) return { ...sel, optionIds: [...others, optionId] };
      if (chosen.length >= max) {
        setMaxHint(group.id);
        return sel;
      }
      return { ...sel, optionIds: [...others, ...chosen, optionId] };
    });
  };

  const submit = () => {
    if (!onAdd || added) return;
    if (!valid) {
      setShowErrors(true);
      const i = invalidGroupIndex(product, selection);
      groupRefs.current[i]?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setAdded(true);
    closeTimer.current = setTimeout(() => onAdd(product, selection, qty, note.trim()), 850);
  };

  const sizeLabel = (s: MenuProduct["sizes"][number]) => locale === "ar" ? s.nameAr : s.nameEn;
  const tags = product.tags.filter((tag) => tag in TAG_KEYS);

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={name}
      className="fixed inset-0 z-[60] flex flex-col bg-bg"
      initial={{ opacity: 0, scale: 0.92, y: 30 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95, y: 24, transition: { duration: 0.22 } }}
      transition={{ opacity: { duration: 0.3 }, default: spring.sheet }}
    >
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6">
        <div className="relative mx-auto grid h-[min(380px,46dvh)] max-w-[640px] place-items-center overflow-hidden rounded-b-[28px] bg-white">
          <motion.div
            className="size-[min(320px,84%)]"
            initial={{ y: 20, scale: 0.9 }}
            animate={{ y: 0, scale: 1 }}
            transition={{ type: "spring", stiffness: 160, damping: 22, delay: 0.1 }}
          >
            <ProductImage src={product.image} eager className="size-full bg-transparent" />
          </motion.div>
          <motion.button
            type="button"
            onClick={onClose}
            whileTap={{ scale: 0.9 }}
            aria-label={t("back")}
            className="absolute start-4 top-[max(16px,env(safe-area-inset-top))] grid size-11 place-items-center rounded-full bg-black text-white"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" className="ltr:rotate-180" aria-hidden>
              <path d="m9 6 6 6-6 6" />
            </svg>
          </motion.button>
        </div>

        <div className="mx-auto flex max-w-[640px] flex-col gap-5 px-[18px] pt-5">
          <div>
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-[22px] leading-snug font-bold">{name}</h2>
            </div>
            {tags.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {tags.map((tag) => (
                  <span key={tag} className="rounded-full bg-tag px-2 py-px text-[11px] font-bold text-tag-ink">
                    {t(TAG_KEYS[tag as keyof typeof TAG_KEYS])}
                  </span>
                ))}
              </div>
            )}
            {desc && <p className="mt-2 text-[14px] leading-relaxed text-ink-3">{desc}</p>}
          </div>

          {product.sizes.length > 1 && (
            <section aria-label={t("size")}>
              <GroupTitle title={t("size")} tag={t("required")} />
              <SegmentedControl
                label={t("size")}
                value={selection.sizeId}
                onChange={(sizeId) => setSelection((s) => ({ ...s, sizeId }))}
                options={product.sizes.map((s) => ({
                  value: s.id,
                  label: (
                    <>
                      <span>{sizeLabel(s)}</span>
                      <span className="tabular text-[12px] font-medium opacity-70">{formatAmount(withOffer(s.price, offerNow(product)))}</span>
                    </>
                  ),
                }))}
              />
            </section>
          )}

          {product.optionGroups.map((group, gi) => {
            const { min, max } = groupBounds(group);
            const gname = pick(group, "name", locale);
            const isBad = badIndex === gi;
            const chosenIds = selection.optionIds;
            const tag = group.required ? t("required") : max > 1 ? t("chooseUpTo", { max }) : t("optional");
            const multi = max > 1;
            const shortSingle = !multi && group.options.length <= 3 && group.options.every((o) => pick(o, "name", locale).length <= 14);
            return (
              <motion.section
                key={group.id}
                ref={(el) => {
                  groupRefs.current[gi] = el;
                }}
                aria-label={gname}
                animate={isBad ? { x: [0, -8, 8, -6, 6, 0] } : { x: 0 }}
                transition={{ duration: 0.4 }}
              >
                <GroupTitle title={gname} tag={tag} danger={isBad} />
                {multi ? (
                  <div className="flex flex-col divide-y divide-line overflow-hidden rounded-[14px] border border-line bg-field">
                    {group.options.map((o) => {
                      const on = chosenIds.includes(o.id);
                      const oname = pick(o, "name", locale);
                      return (
                        <label key={o.id} className="flex min-h-14 cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5">
                          <span className="text-[14px]">
                            {oname}
                            {o.price > 0 && <span className="tabular ms-1.5 text-ink-3">+{formatAmount(o.price)}</span>}
                          </span>
                          <ToggleSwitch checked={on} onChange={() => toggleOption(group, o.id)} label={oname} />
                        </label>
                      );
                    })}
                    <AnimatePresence>
                      {maxHint === group.id && (
                        <motion.p
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          onAnimationComplete={() => setTimeout(() => setMaxHint((h) => (h === group.id ? null : h)), 1600)}
                          className="px-3.5 py-2 text-[12px] text-season-ink"
                          role="status"
                        >
                          {t("maxReached", { max })}
                        </motion.p>
                      )}
                    </AnimatePresence>
                  </div>
                ) : shortSingle && group.required ? (
                  <SegmentedControl
                    label={gname}
                    value={group.options.find((o) => chosenIds.includes(o.id))?.id ?? null}
                    onChange={(id) => toggleOption(group, id)}
                    options={group.options.map((o) => ({
                      value: o.id,
                      label: (
                        <>
                          <span>{pick(o, "name", locale)}</span>
                          {o.price > 0 && <span className="tabular text-[12px] font-medium opacity-70">+{formatAmount(o.price)}</span>}
                        </>
                      ),
                    }))}
                  />
                ) : (
                  <div role="radiogroup" aria-label={gname} className="flex flex-wrap gap-2">
                    {group.options.map((o) => (
                      <OptionPill key={o.id} active={chosenIds.includes(o.id)} onClick={() => toggleOption(group, o.id)}>
                        {pick(o, "name", locale)}
                        {o.price > 0 && <span className="tabular text-[12px] opacity-70">+{formatAmount(o.price)}</span>}
                      </OptionPill>
                    ))}
                  </div>
                )}
                {min > 1 && <p className="mt-1.5 text-[12px] text-ink-3">{min}+</p>}
              </motion.section>
            );
          })}

          {onAdd && (
            <section>
              <label htmlFor="pv-note" className="mb-2 block text-[14px] font-semibold text-ink-soft">
                {t("note")} <span className="text-[12px] font-normal text-ink-3">· {t("optional")}</span>
              </label>
              <input
                id="pv-note"
                value={note}
                maxLength={200}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t("notePlaceholder")}
                className="h-12 w-full rounded-[12px] border border-hair bg-input px-3.5 text-[16px] text-ink placeholder:text-ink-3 focus:border-line-strong focus:outline-none"
              />
            </section>
          )}
        </div>
      </div>

      <div className="border-t border-line bg-bg/95 px-[18px] pt-3 pb-[max(14px,env(safe-area-inset-bottom))] backdrop-blur">
        <div className="mx-auto flex max-w-[640px] items-center gap-3">
          {onAdd ? (
            <>
              <QtyControl value={qty} onChange={setQty} />
              <motion.button
                type="button"
                onClick={submit}
                whileTap={added ? undefined : { scale: 0.97 }}
                transition={spring.press}
                aria-live="polite"
                className={cn(
                  "flex h-[54px] min-w-0 flex-1 items-center justify-center gap-2 rounded-full px-4 text-[15px] font-bold text-white transition-colors duration-300",
                  added ? "bg-action-press" : valid ? "bg-action" : "bg-action/60",
                )}
              >
                <AnimatePresence mode="wait" initial={false}>
                  {added ? (
                    <motion.span key="done" className="inline-flex items-center gap-2" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} transition={spring.pop}>
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <motion.path d="M5 12.5l4.5 4.5L19 7.5" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.45, ease: "easeOut", delay: 0.08 }} />
                      </svg>
                      {t("added")}
                    </motion.span>
                  ) : (
                    <motion.span key="add" className="truncate" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }}>
                      {t("addToOrder")} · <Money fils={price * qty} />
                    </motion.span>
                  )}
                </AnimatePresence>
              </motion.button>
            </>
          ) : (
            <div className="flex w-full items-center justify-between gap-3 py-1.5">
              <Money fils={price} className="text-[18px] font-bold" />
              <span className="text-end text-[13px] text-ink-2">{t("browseHint")}</span>
            </div>
          )}
        </div>
        {showErrors && !valid && onAdd && (
          <p role="alert" className="mx-auto mt-2 max-w-[640px] text-center text-[12px] text-season-ink">
            {t("chooseRequired")}
          </p>
        )}
      </div>
    </motion.div>
  );
}

function GroupTitle({ title, tag, danger }: { title: string; tag: string; danger?: boolean }) {
  return (
    <div className="mb-2 flex items-baseline justify-between gap-2">
      <h3 className="text-[14px] font-semibold text-ink-soft">{title}</h3>
      <span className={cn("text-[12px]", danger ? "font-bold text-season-ink" : "text-ink-3")}>{tag}</span>
    </div>
  );
}

function QtyControl({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const t = useT(menuDict);
  const btn = "grid size-11 place-items-center rounded-full bg-control text-ink disabled:opacity-40";
  return (
    <div className="flex shrink-0 items-center gap-1 rounded-full border border-line bg-field p-[3px] ltr:flex-row-reverse" role="group" aria-label={t("qty")}>
      <motion.button type="button" whileTap={{ scale: 0.85 }} className={btn} onClick={() => onChange(Math.min(99, value + 1))} disabled={value >= 99} aria-label={t("increase")}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
          <path d="M12 5v14M5 12h14" />
        </svg>
      </motion.button>
      <motion.span key={value} initial={{ scale: 1.35 }} animate={{ scale: 1 }} transition={spring.pop} className="tabular min-w-6 text-center text-[16px] font-bold" aria-live="polite">
        {value}
      </motion.span>
      <motion.button type="button" whileTap={{ scale: 0.85 }} className={btn} onClick={() => onChange(Math.max(1, value - 1))} disabled={value <= 1} aria-label={t("decrease")}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
          <path d="M5 12h14" />
        </svg>
      </motion.button>
    </div>
  );
}
