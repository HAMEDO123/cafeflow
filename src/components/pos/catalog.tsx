"use client";

import { Search, SlidersHorizontal, X } from "@/components/ui/icons";
import { motion } from "motion/react";
import Image from "next/image";
import { memo, useEffect, useMemo, useRef } from "react";
import { cn } from "@/lib/cn";
import { usePosText } from "./lib/i18n";
import { needsSheet } from "./lib/ticket";
import { offerPercent, withOffer } from "@/lib/offers";
import type { MenuCategory, MenuProduct } from "./lib/types";

/** Right-side (start) vertical category rail; the active category is filled orange. */
export function CategoryRail({ categories, active, onPick }: { categories: MenuCategory[]; active: number | null; onPick: (id: number) => void }) {
  const { t, name } = usePosText();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <nav ref={ref} aria-label={t("categories")} className="no-scrollbar flex w-[120px] shrink-0 flex-col gap-2 overflow-y-auto border-e border-line px-2.5 py-3.5">
      {categories.map((c) => {
        const on = c.id === active;
        return (
          <button
            key={c.id}
            type="button"
            aria-current={on ? "true" : undefined}
            onClick={() => onPick(c.id)}
            className={cn(
              "min-h-12 shrink-0 rounded-control border px-2 py-3 text-[13px] leading-snug font-semibold text-ink transition-colors duration-200",
              on ? "border-season bg-season text-white" : "border-line bg-field hover:border-line-strong",
            )}
          >
            {name(c)}
          </button>
        );
      })}
    </nav>
  );
}

const Tile = memo(function Tile({ product, onTap, priority }: { product: MenuProduct; onTap: (p: MenuProduct) => void; priority: boolean }) {
  const { t, name, money } = usePosText();
  const from = product.sizes.length > 1;
  const offer = offerPercent(product.offers, null);
  return (
    <motion.button
      type="button"
      layout="position"
      variants={{ hidden: { opacity: 0, y: 10 }, show: { opacity: 1, y: 0 } }}
      whileTap={{ scale: 0.94 }}
      transition={{ type: "spring", stiffness: 500, damping: 24 }}
      onClick={() => onTap(product)}
      className="group flex flex-col overflow-hidden rounded-card border border-line bg-surface text-start text-ink transition-colors hover:border-line-4"
    >
      <span className="relative block h-[120px] w-full bg-white light:border-b light:border-line">
        {product.image && (
          <Image src={product.image} alt="" fill sizes="220px" unoptimized priority={priority} className="object-contain" />
        )}
        {offer > 0 && <span className="absolute start-2 top-2 rounded-full bg-danger px-2 py-0.5 text-[11px] font-black text-white" data-offer dir="ltr">-{offer}%</span>}
        {needsSheet(product) && (
          <span className="absolute end-2 bottom-2 grid size-6 place-items-center rounded-full bg-black/75 text-white" title={t("hasOptions")}>
            <SlidersHorizontal className="size-3" aria-hidden />
            <span className="sr-only">{t("hasOptions")}</span>
          </span>
        )}
      </span>
      <span className="flex w-full flex-col gap-1 px-3 py-2.5">
        <span className="line-clamp-2 text-[13px] leading-snug font-bold">{name(product)}</span>
        <span className="tabular text-[13px] text-price">
          {from ? t("fromPrice", { price: money(withOffer(product.price, offer)) }) : money(withOffer(product.price, offer))}
          {offer > 0 && <span className="ms-1.5 text-[11px] text-ink-4 line-through">{money(product.price)}</span>}
        </span>
      </span>
    </motion.button>
  );
});

/** Search (or barcode) box + the 4-column tile grid. */
export function ProductGrid({
  products,
  query,
  onQuery,
  onTap,
  onSubmitSearch,
  title,
  searchRef,
}: {
  products: MenuProduct[];
  query: string;
  onQuery: (q: string) => void;
  onTap: (p: MenuProduct) => void;
  onSubmitSearch: () => void;
  title: string;
  searchRef: React.RefObject<HTMLInputElement | null>;
}) {
  const { t } = usePosText();
  const listKey = useMemo(() => products.map((p) => p.id).join(","), [products]);
  return (
    <main className="no-scrollbar min-w-0 flex-1 overflow-y-auto p-4">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmitSearch();
        }}
        className="mb-3.5 flex items-center gap-2.5 rounded-control border border-line bg-field px-3.5 py-1.5"
      >
        <Search className="size-[18px] shrink-0 text-ink-4" aria-hidden />
        <label htmlFor="pos-q" className="sr-only">
          {t("searchLabel")}
        </label>
        <input
          id="pos-q"
          ref={searchRef}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder={t("searchPlaceholder")}
          autoComplete="off"
          enterKeyHint="search"
          className="h-9 min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-3"
        />
        {query && (
          <button type="button" onClick={() => onQuery("")} aria-label={t("clearSearch")} className="grid size-9 place-items-center rounded-full text-ink-3 hover:text-ink">
            <X className="size-4" aria-hidden />
          </button>
        )}
      </form>
      <h2 className="sr-only">{title}</h2>
      {products.length === 0 ? (
        <p className="mt-16 text-center text-sm text-ink-3">{t("noResults")}</p>
      ) : (
        <motion.div
          key={listKey}
          initial="hidden"
          animate="show"
          variants={{ hidden: {}, show: { transition: { staggerChildren: 0.025 } } }}
          className="grid grid-cols-3 gap-3 min-[1180px]:grid-cols-4"
        >
          {products.map((p, i) => (
            <Tile key={p.id} product={p} onTap={onTap} priority={i < 8} />
          ))}
        </motion.div>
      )}
    </main>
  );
}
