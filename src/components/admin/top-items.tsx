"use client";

import { motion } from "motion/react";
import { adminDict } from "@/i18n/dictionaries/admin";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { formatMoney } from "@/lib/money";

type Item = { productId: number | null; nameAr: string; nameEn: string; qty: number; sales: number };

/** Best sellers with their photos: bars grow in turn, and the list re-orders itself as the day goes on. */
export function TopItems({ items, images }: { items: Item[]; images: Record<number, string> }) {
  const t = useT(adminDict);
  const { locale } = useLocale();
  const max = Math.max(1, ...items.map((i) => i.qty));
  return (
    <ol className="flex flex-col gap-1">
      {items.map((item, i) => {
        const image = item.productId === null ? null : images[item.productId];
        return (
          <motion.li layout key={item.productId ?? item.nameAr} transition={{ type: "spring", stiffness: 380, damping: 34 }} className="group flex items-center gap-3 rounded-2xl p-1.5 transition-colors hover:bg-control/60">
            <span className="relative size-12 shrink-0">
              <span className="absolute inset-0 overflow-hidden rounded-2xl bg-white">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {image && <img src={image} alt="" loading="lazy" className="size-full object-contain transition-transform duration-500 ease-out group-hover:scale-125" />}
              </span>
              <span className="tabular absolute -end-1.5 -bottom-1 grid size-5 place-items-center rounded-full border-2 border-surface bg-season text-[10px] font-bold text-white">{i + 1}</span>
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate text-[15px] font-semibold">{pick(item, "name", locale)}</span>
                <span className="tabular shrink-0 text-sm text-ink-2">{t("qtyShort", { qty: item.qty })}</span>
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-control">
                  <motion.span className="block h-full origin-left rounded-full bg-action rtl:origin-right" initial={{ scaleX: 0 }} whileInView={{ scaleX: item.qty / max }} viewport={{ once: true }} animate={{ scaleX: item.qty / max }} transition={{ type: "spring", stiffness: 70, damping: 18, delay: 0.15 + i * 0.07 }} />
                </span>
                <span className="tabular w-0 overflow-hidden text-xs whitespace-nowrap text-ink-3 transition-[width] duration-300 group-hover:w-20">{formatMoney(item.sales, locale)}</span>
              </div>
            </div>
          </motion.li>
        );
      })}
    </ol>
  );
}
