"use client";

import { TriangleAlert } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { invDict } from "@/i18n/dictionaries/inventory";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { fmtQty, type Unit } from "./format";

export type PrepLite = { yieldQty: number; lines: { itemId: number; qty: number; nameAr: string; nameEn: string; baseUnit: Unit; track?: boolean }[] };

/**
 * Under the production form: with a recipe, the ingredients that will be deducted (and whether
 * the site has them); without one, a warning and the explicit "produce without deducting
 * ingredients" confirmation that the server requires.
 */
export function ProductionCheck({ prep, base, onHand, confirmed, onConfirm }: { prep: PrepLite | null; base: number; onHand: Record<number, number>; confirmed: boolean; onConfirm: (v: boolean) => void }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  return (
    <AnimatePresence mode="wait" initial={false}>
      {prep ? (
        base > 0 && (
          <motion.div key="recipe" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring.sheet} className="rounded-card border border-line bg-well p-3 text-[13px]" data-production="recipe">
            <p className="mb-2 font-semibold">{t("ingredientsOut")}</p>
            <div className="flex flex-col gap-1.5">
              {prep.lines.map((l) => {
                const need = (l.qty * base) / prep.yieldQty;
                const have = onHand[l.itemId] ?? 0;
                const short = l.track !== false && have < need - 0.005;
                return (
                  <div key={l.itemId} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate">{pick(l, "name", locale)}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      <bdi className="font-semibold">−{fmtQty(need, l.baseUnit, t)}</bdi>
                      {l.track !== false && <bdi className={cn("text-[11px]", short ? "font-semibold text-danger-ink" : "text-ink-4")}>{short ? t("shortQty", { qty: fmtQty(need - have, l.baseUnit, t) }) : t("haveQty", { qty: fmtQty(have, l.baseUnit, t) })}</bdi>}
                    </span>
                  </div>
                );
              })}
            </div>
          </motion.div>
        )
      ) : (
        <motion.div key="none" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={spring.pop} className="flex flex-col gap-3 rounded-card border border-warning/45 bg-warning-soft p-3.5" role="alert" data-production="no-recipe">
          <div className="flex gap-2.5">
            <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden />
            <div className="min-w-0 text-[13px] leading-6">
              <p className="text-[14px] font-bold text-ink">{t("noRecipeWarnTitle")}</p>
              <p className="text-ink-2">{t("noRecipeWarn")}</p>
            </div>
          </div>
          <label className={cn("flex min-h-12 cursor-pointer items-center gap-3 rounded-[12px] border px-3 transition-colors", confirmed ? "border-warning bg-sheet" : "border-warning/40 bg-sheet/60")}>
            <input type="checkbox" checked={confirmed} onChange={(e) => onConfirm(e.target.checked)} className="size-5 shrink-0 accent-[#b7791f]" data-action="confirm-no-recipe" />
            <span className="text-[14px] font-semibold">{t("produceWithoutRecipe")}</span>
          </label>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
