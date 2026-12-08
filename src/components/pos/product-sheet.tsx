"use client";

import { Check } from "@/components/ui/icons";
import { offerPercent, withOffer } from "@/lib/offers";
import { motion } from "motion/react";
import Image from "next/image";
import { useState } from "react";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { cn } from "@/lib/cn";
import { usePosText } from "./lib/i18n";
import { configPrice, defaultConfig, lineFromProduct, type NewLineInput, type TicketLine } from "./lib/ticket";
import type { MenuOptionGroup, MenuProduct } from "./lib/types";
import { PosModal } from "./overlay";
import { Segmented } from "./segmented";

type Props = {
  product: MenuProduct | null;
  /** When editing an existing (new) ticket line. */
  editing?: TicketLine | null;
  onClose: () => void;
  onSubmit: (line: NewLineInput) => void;
};

const groupValid = (g: MenuOptionGroup, picked: number[]) => {
  const n = g.options.filter((o) => picked.includes(o.id)).length;
  const min = g.required ? Math.max(1, g.min) : g.min;
  return n >= min && (g.max <= 0 || n <= g.max);
};

/** Quick modifier sheet: sizes and single-choice groups as segmented controls, add-ons as pills. */
export function ProductSheet({ product, editing, onClose, onSubmit }: Props) {
  return (
    <PosModal open={!!product} onClose={onClose} title={product ? product.nameAr : ""} hideTitle width={600}>
      {product && <SheetBody key={`${product.id}:${editing?.key ?? ""}`} product={product} editing={editing ?? null} onSubmit={onSubmit} />}
    </PosModal>
  );
}

function SheetBody({ product, editing, onSubmit }: { product: MenuProduct; editing: TicketLine | null; onSubmit: (line: NewLineInput) => void }) {
  const { t, name, money } = usePosText();
  const init = editing ? { sizeId: editing.sizeId, optionIds: editing.optionIds } : defaultConfig(product);
  const [sizeId, setSizeId] = useState<number | null>(init.sizeId);
  const [picked, setPicked] = useState<number[]>(init.optionIds);
  const [qty, setQty] = useState(editing?.qty ?? 1);
  const [note, setNote] = useState(editing?.note ?? "");
  const unit = configPrice(product, sizeId, picked);
  const valid = (product.sizes.length === 0 || sizeId !== null) && product.optionGroups.every((g) => groupValid(g, picked));

  const setGroup = (g: MenuOptionGroup, ids: number[]) => setPicked((cur) => [...cur.filter((id) => !g.options.some((o) => o.id === id)), ...ids]);
  const toggle = (g: MenuOptionGroup, id: number) => {
    const inGroup = picked.filter((p) => g.options.some((o) => o.id === p));
    if (inGroup.includes(id)) return setGroup(g, inGroup.filter((x) => x !== id));
    if (g.max === 1) return setGroup(g, [id]);
    if (g.max > 0 && inGroup.length >= g.max) return;
    setGroup(g, [...inGroup, id]);
  };
  const plus = (fils: number) => (fils > 0 ? `+${money(fils)}` : undefined);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-4 border-b border-line pt-1 pb-4">
        <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="relative size-24 shrink-0 overflow-hidden rounded-card bg-white">
          {product.image && <Image src={product.image} alt="" fill sizes="96px" unoptimized className="object-contain" />}
        </motion.div>
        <div className="min-w-0 flex-1 pe-10">
          <h3 className="text-xl leading-snug font-bold">{name(product)}</h3>
          <p className="tabular mt-1 text-ink-2">{money(unit)}</p>
        </div>
      </div>

      {product.sizes.length > 1 && (
        <section>
          <h4 className="mb-2 text-sm font-semibold text-ink-2">{t("size")}</h4>
          <Segmented
            label={t("size")}
            value={sizeId}
            onChange={setSizeId}
            options={product.sizes.map((s) => ({ value: s.id, label: name(s), sub: money(withOffer(s.price, offerPercent(product.offers, null))) }))}
          />
        </section>
      )}

      {product.optionGroups.map((g) => {
        const inGroup = picked.filter((p) => g.options.some((o) => o.id === p));
        const single = g.max === 1;
        const asSegments = single && g.required && g.options.length <= 4;
        return (
          <section key={g.id}>
            <h4 className="mb-2 flex items-baseline gap-2 text-sm font-semibold text-ink-2">
              {name(g)}
              <span className="text-xs font-normal text-ink-3">{single ? t("chooseOne") : g.max > 1 ? t("chooseUpTo", { max: g.max }) : ""}</span>
            </h4>
            {asSegments ? (
              <Segmented
                label={name(g)}
                value={inGroup[0] ?? null}
                onChange={(id) => setGroup(g, [id])}
                options={g.options.map((o) => ({ value: o.id, label: name(o), sub: plus(o.price) }))}
                size="sm"
              />
            ) : (
              <div className="flex flex-wrap gap-2">
                {g.options.map((o) => {
                  const on = inGroup.includes(o.id);
                  return (
                    <motion.button
                      key={o.id}
                      type="button"
                      aria-pressed={on}
                      whileTap={{ scale: 0.95 }}
                      onClick={() => toggle(g, o.id)}
                      className={cn(
                        "flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors",
                        on ? "border-ink bg-ink text-bg" : "border-line-strong text-ink hover:bg-control",
                      )}
                    >
                      {on && <Check className="size-3.5" strokeWidth={3} aria-hidden />}
                      {name(o)}
                      {o.price > 0 && <span className={cn("tabular text-xs", on ? "text-bg/70" : "text-ink-3")}>{plus(o.price)}</span>}
                    </motion.button>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}

      <section>
        <label htmlFor="line-note" className="mb-2 block text-sm font-semibold text-ink-2">
          {t("lineNote")}
        </label>
        <input
          id="line-note"
          value={note}
          maxLength={200}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t("lineNotePlaceholder")}
          className="h-12 w-full rounded-control border border-line bg-field-2 px-3.5 text-[15px] text-ink outline-none placeholder:text-ink-3 focus:border-line-strong"
        />
      </section>

      <div className="sticky -bottom-6 z-10 -mx-6 -mb-6 flex items-center gap-3 border-t border-line bg-field px-6 pt-3 pb-6">
        <QuantityStepper value={qty} onChange={setQty} />
        <motion.button
          type="button"
          data-autofocus
          whileTap={{ scale: 0.97 }}
          disabled={!valid}
          onClick={() => onSubmit(lineFromProduct(product, sizeId, picked, qty, note.trim()))}
          className="tabular h-14 flex-1 rounded-full bg-action text-base font-bold text-white hover:brightness-110 disabled:opacity-50"
        >
          {t(editing ? "updateLine" : "addToTicket", { price: money(unit * qty) })}
        </motion.button>
      </div>
    </div>
  );
}
