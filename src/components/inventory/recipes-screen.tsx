"use client";

import { ArrowDownUp, Copy, Minus, Pencil, Plus, Search, X } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Switch, useAdminApi } from "@/components/admin/ui";
import { Button, Dialog } from "@/components/ui";
import { latinDigits } from "@/lib/money";
import { invDict } from "@/i18n/dictionaries/inventory";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { spring } from "@/lib/motion";
import { marginFor, requirementsFor, type EffectLite } from "@/server/stock-math";
import { baseUnitLabel, CATEGORY_DOT, fmtQty, money3, unitCostLabel } from "./format";
import { ItemPicker, NumField, type CatalogItem } from "./shared";

type Size = { id: number; nameAr: string; nameEn: string; price: number };
type Opt = { id: number; nameAr: string; nameEn: string; price: number };
type Effect = { id?: number; optionId: number; kind: "add" | "replace"; itemId: number; replacesItemId: number | null; qty: number | null };
type Line = { key: string; sizeId: number | null; itemId: number; qty: number };
export type RecipeData = {
  product: { id: number; nameAr: string; nameEn: string; image: string | null; price: number; categoryAr: string; categoryEn: string; sizes: Size[]; optionGroups: { id: number; nameAr: string; nameEn: string; options: Opt[] }[] };
  lines: { id: number; sizeId: number | null; itemId: number; qty: number }[];
  effects: Effect[];
};
type ProductRow = { id: number; nameAr: string; nameEn: string; image: string | null; categoryAr: string; categoryEn: string; hasRecipe: boolean; sizes: { id: number | null; nameAr: string; nameEn: string; price: number; cost: number; marginPct: number; foodCostPct: number }[] };
type Prep = { id: number; outputItemId: number; yieldQty: number; note: string | null; unitCostMf: number; output: { id: number; nameAr: string; nameEn: string; baseUnit: "g" | "ml" | "pcs" }; lines: { itemId: number; qty: number; costFils: number; item: { nameAr: string; nameEn: string; baseUnit: "g" | "ml" | "pcs" } }[] };

let keySeq = 0;
const k = () => `l${++keySeq}`;

export function RecipesScreen({ tab, openPrep = null, products, catalog, preps, recipe, locations, taxRate }: { tab: "recipe" | "margins" | "preps"; openPrep?: number | null; products: ProductRow[]; catalog: CatalogItem[]; preps: Prep[]; recipe: RecipeData; locations: Record<number, { nameAr: string; nameEn: string }>; taxRate: number }) {
  const t = useT(invDict);
  const tabs = [
    { key: "recipe", label: t("tabRecipe") },
    { key: "margins", label: t("tabMargins") },
    { key: "preps", label: t("tabPreps") },
  ] as const;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[26px] leading-tight font-bold md:text-[28px]">{t("recipesTitle")}</h1>
        <nav className="flex gap-1 border-b border-line" aria-label={t("recipesTitle")}>
          {tabs.map((x) => (
            <Link
              key={x.key}
              href={`/admin/recipes?tab=${x.key}${x.key === "recipe" ? `&product=${recipe.product.id}` : ""}`}
              aria-current={tab === x.key ? "page" : undefined}
              className={cn("relative px-3.5 py-2.5 text-[14px] font-semibold", tab === x.key ? "text-ink" : "text-ink-3 hover:text-ink")}
            >
              {x.label}
              {tab === x.key && <motion.span layoutId="recipe-tab" transition={spring.thumb} className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-season" />}
            </Link>
          ))}
        </nav>
      </div>
      {tab === "recipe" && <RecipeEditor products={products} catalog={catalog} preps={preps} recipe={recipe} locations={locations} taxRate={taxRate} />}
      {tab === "margins" && <MarginsTable products={products} />}
      {tab === "preps" && <PrepsPanel preps={preps} catalog={catalog} openPrep={openPrep} />}
    </div>
  );
}

// --- product picker ----------------------------------------------------------------------------

function ProductPicker({ products, current }: { products: ProductRow[]; current: number }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const missing = products.filter((p) => !p.hasRecipe).length;
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return products.filter((p) => (!onlyMissing || !p.hasRecipe) && (!s || p.nameAr.includes(q.trim()) || p.nameEn.toLowerCase().includes(s))).slice(0, 80);
  }, [products, q, onlyMissing]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-[260px] flex-1 md:max-w-md">
        <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-ink-4" aria-hidden />
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder={t("pickProduct")}
          aria-label={t("pickProduct")}
          className="h-11 w-full rounded-full border border-line bg-field ps-9 pe-4 text-[14px] text-ink placeholder:text-ink-4 focus:border-line-strong focus:outline-none"
        />
        <AnimatePresence>
          {open && (
            <motion.ul
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={spring.press}
              className="absolute inset-x-0 top-full z-40 mt-1 max-h-80 overflow-y-auto rounded-card border border-line-2 bg-sheet py-1 shadow-pop"
            >
              {list.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setOpen(false);
                      setQ("");
                      router.push(`/admin/recipes?product=${p.id}`);
                    }}
                    className={cn("flex min-h-11 w-full items-center gap-3 px-3 text-start hover:bg-control", p.id === current && "bg-control")}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-semibold">{pick(p, "name", locale)}</span>
                      <span className="block truncate text-[11px] text-ink-4">{pick(p, "category", locale)}</span>
                    </span>
                    {!p.hasRecipe && <span className="shrink-0 rounded-full bg-season-soft px-2 py-0.5 text-[11px] font-semibold text-season-ink">{t("noRecipe")}</span>}
                  </button>
                </li>
              ))}
            </motion.ul>
          )}
        </AnimatePresence>
      </div>
      <button
        type="button"
        aria-pressed={onlyMissing}
        onClick={() => {
          setOnlyMissing((v) => !v);
          setOpen(true);
        }}
        className={cn("h-11 rounded-full border px-3.5 text-[13px] font-semibold transition-colors", onlyMissing ? "border-season bg-season text-white" : "border-line-3 text-ink-2 hover:text-ink")}
      >
        {t("noRecipeFilter", { n: missing })}
      </button>
    </div>
  );
}

/** Typed amount of a recipe line (4 decimals: 1/12 of a cake is 0.0833). */
function QtyInput({ qty, label, onSave }: { qty: number; label: string; onSave: (v: number) => void }) {
  const shown = String(Math.round(qty * 10000) / 10000);
  const [v, setV] = useState(shown);
  const done = () => {
    const n = Math.round(Number(latinDigits(v).replace(",", ".")) * 10000) / 10000;
    if (v !== shown && Number.isFinite(n) && n > 0) onSave(n);
    else setV(shown);
  };
  return <input dir="ltr" inputMode="decimal" aria-label={label} value={v} onChange={(e) => setV(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} className="tabular h-9 w-16 rounded-[8px] border border-line bg-field text-center text-[14px] font-bold text-ink outline-none focus:border-line-strong" />;
}

// --- editor ------------------------------------------------------------------------------------

const stepFor = (unit: "g" | "ml" | "pcs", qty: number) => (unit === "pcs" ? (qty < 1 ? 0.05 : 1) : unit === "ml" ? (qty >= 100 ? 10 : 5) : qty >= 100 ? 10 : 1);

function RecipeEditor({ products, catalog, preps, recipe, locations, taxRate }: { products: ProductRow[]; catalog: CatalogItem[]; preps: Prep[]; recipe: RecipeData; locations: Record<number, { nameAr: string; nameEn: string }>; taxRate: number }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useAdminApi();
  const p = recipe.product;
  const sizes: (Size | { id: null; nameAr: string; nameEn: string; price: number })[] = p.sizes.length ? p.sizes : [{ id: null, nameAr: t("noSizes"), nameEn: t("noSizes"), price: p.price }];
  const [sizeIdx, setSizeIdx] = useState(0);
  const [lines, setLines] = useState<Line[]>(() => recipe.lines.map((l) => ({ key: k(), sizeId: l.sizeId, itemId: l.itemId, qty: l.qty })));
  const [effects, setEffects] = useState<Effect[]>(recipe.effects);
  const [dirty, setDirty] = useState(false);
  const [mods, setMods] = useState<number[]>([]);
  const [adding, setAdding] = useState(false);
  const [editOpt, setEditOpt] = useState<Opt | null>(null);
  const [factor, setFactor] = useState("1.4");
  const size = sizes[sizeIdx];
  const byId = useMemo(() => new Map(catalog.map((c) => [c.id, c])), [catalog]);
  const costs = useMemo(() => new Map(catalog.map((c) => [c.id, c.costMf])), [catalog]);
  const allOptions = p.optionGroups.flatMap((g) => g.options);
  const effectOptions = allOptions.filter((o) => effects.some((e) => e.optionId === o.id));

  const visible = lines
    .filter((l) => l.sizeId === null || l.sizeId === size.id)
    .map((l, i) => ({ l, i, pack: byId.get(l.itemId)?.category === "packaging" ? 1 : 0 }))
    .sort((a, b) => a.pack - b.pack || a.i - b.i)
    .map((x) => x.l);
  const activeEffects: EffectLite[] = effects.filter((e) => mods.includes(e.optionId));
  const base = requirementsFor({ lines: visible.map((l) => ({ itemId: l.itemId, sizeId: l.sizeId, qty: l.qty })), sizeId: size.id, effects: [], qty: 1 });
  const req = requirementsFor({ lines: visible.map((l) => ({ itemId: l.itemId, sizeId: l.sizeId, qty: l.qty })), sizeId: size.id, effects: activeEffects, qty: 1 });
  const totalCost = [...req].reduce((s, [id, q]) => s + (q * (costs.get(id) ?? 0)) / 1000, 0);
  const price = size.price + allOptions.filter((o) => mods.includes(o.id)).reduce((s, o) => s + o.price, 0);
  const m = marginFor(price, totalCost, taxRate);
  const good = m.marginPct >= 70;

  const edit = (next: Line[]) => {
    setLines(next);
    setDirty(true);
  };
  const setQty = (line: Line, qty: number) => edit(lines.map((l) => (l.key === line.key ? { ...l, qty: Math.max(0, Math.round(qty * 10000) / 10000) } : l)));
  const toggleScope = (line: Line) => {
    if (!p.sizes.length) return;
    if (line.sizeId === null) {
      edit([...lines.filter((l) => l.key !== line.key), ...p.sizes.map((z) => ({ key: k(), sizeId: z.id, itemId: line.itemId, qty: line.qty }))]);
    } else {
      const same = lines.filter((l) => l.itemId === line.itemId && l.sizeId !== null);
      edit([...lines.filter((l) => !(l.itemId === line.itemId && l.sizeId !== null)), { key: k(), sizeId: null, itemId: line.itemId, qty: line.qty }]);
      void same;
    }
  };

  const save = async () => {
    const out = await call<RecipeData>(`/api/inventory/recipes/${p.id}`, { method: "PUT", body: { lines: lines.map((l) => ({ sizeId: l.sizeId, itemId: l.itemId, qty: l.qty })) }, success: t("recipeSaved") });
    if (out) {
      setLines(out.lines.map((l) => ({ key: k(), sizeId: l.sizeId, itemId: l.itemId, qty: l.qty })));
      setDirty(false);
    }
  };
  const copy = async () => {
    if (p.sizes.length < 2) return;
    const from = p.sizes[0];
    const to = p.sizes[Math.max(1, sizeIdx)];
    const out = await call<RecipeData>(`/api/inventory/recipes/${p.id}/copy`, { body: { fromSizeId: from.id, toSizeId: to.id, factor: Number(factor) || 1 }, success: t("copied") });
    if (out) {
      setLines(out.lines.map((l) => ({ key: k(), sizeId: l.sizeId, itemId: l.itemId, qty: l.qty })));
      setDirty(false);
    }
  };

  const prepItem = visible.map((l) => byId.get(l.itemId)).find((c) => c?.isPrepared);
  const prep = prepItem ? preps.find((x) => x.outputItemId === prepItem.id) : undefined;
  const productRow = products.find((x) => x.id === p.id);
  const circ = 2 * Math.PI * 70;

  return (
    <div className="flex flex-col gap-4">
      <ProductPicker products={products} current={p.id} />

      <div className="flex flex-wrap items-center gap-4">
        <span className="flex size-[72px] shrink-0 items-center justify-center overflow-hidden rounded-tile bg-white">
          {p.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.image} alt="" className="size-full object-contain" />
          ) : null}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[12px] text-ink-3">
            {t("recipesTitle")} · {pick(p, "category", locale)}
          </p>
          <h2 className="mt-0.5 truncate text-[24px] font-bold">{pick(p, "name", locale)}</h2>
        </div>
        {sizes.length > 1 && (
          <div className="relative grid w-[240px] rounded-control border border-line-2 bg-field p-1" style={{ gridTemplateColumns: `repeat(${sizes.length}, minmax(0, 1fr))` }} role="tablist">
            {sizes.map((z, i) => (
              <button key={z.id ?? i} type="button" role="tab" aria-selected={i === sizeIdx} onClick={() => setSizeIdx(i)} className={cn("relative z-[1] h-9 truncate px-1 text-[13px] font-semibold transition-colors", i === sizeIdx ? "text-invert-ink" : "text-ink-2")}>
                {i === sizeIdx && <motion.span layoutId="recipe-size" transition={{ type: "spring", stiffness: 420, damping: 30 }} className="absolute inset-0 -z-[1] rounded-[9px] bg-invert shadow-thumb" />}
                {pick(z, "name", locale)}
              </button>
            ))}
          </div>
        )}
        <Button onClick={save} disabled={!dirty} loading={busy} className="rounded-full px-5">
          {t("saveRecipe")}
        </Button>
      </div>

      {productRow && !productRow.hasRecipe && lines.length === 0 && <p className="rounded-card border border-season-line bg-season-surface px-4 py-3 text-[13px] text-season-ink">{t("noRecipeReason")}</p>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <section className="flex min-w-0 flex-col gap-3">
          <div className="overflow-hidden rounded-tile border border-line bg-sheet">
            <div className="hidden grid-cols-[2.2fr_1.6fr_1fr_1fr_28px] gap-2.5 border-b border-line px-4 py-3 text-[12px] text-ink-4 md:grid">
              <span>{t("colIngredient")}</span>
              <span>{/cup|كاس/i.test(p.categoryEn) || p.categoryEn.match(/coffee|tea|chocolate|frapp|mojito|juice|drink/i) ? t("colPerCup") : t("colPerUnit")}</span>
              <span>{t("colUnitCost")}</span>
              <span>{t("colCost")}</span>
              <span />
            </div>
            <AnimatePresence initial={false}>
              {visible.map((l, idx) => {
                const c = byId.get(l.itemId);
                if (!c) return null;
                const replaced = activeEffects.find((e) => e.kind === "replace" && e.replacesItemId === l.itemId);
                const added = activeEffects.filter((e) => e.kind === "add" && e.itemId === l.itemId).reduce((s, e) => s + (e.qty ?? 0), 0);
                const shown = replaced ? byId.get(replaced.itemId) ?? c : c;
                const qty = replaced ? (replaced.qty ?? base.get(l.itemId) ?? l.qty) : l.qty + added;
                const changed = !!replaced || added > 0;
                const loc = locations[shown.id];
                const cost = (qty * shown.costMf) / 1000;
                return (
                  <motion.div
                    key={l.key}
                    layout
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    transition={{ type: "spring", stiffness: 320, damping: 30, delay: idx * 0.03 }}
                    className={cn("grid grid-cols-[1fr_auto] items-center gap-x-2.5 gap-y-2 border-b border-line px-4 py-3 transition-colors md:grid-cols-[2.2fr_1.6fr_1fr_1fr_28px]", changed && "bg-season-surface")}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span className="size-2.5 shrink-0 rounded-full" style={{ background: CATEGORY_DOT[shown.category] ?? "#777" }} aria-hidden />
                      <span className="min-w-0">
                        <span className="block truncate text-[14px] font-semibold">{pick(shown, "name", locale)}</span>
                        <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-4">
                          {loc && <span>{pick(loc, "name", locale)}</span>}
                          {p.sizes.length > 0 && (
                            <button type="button" onClick={() => toggleScope(l)} className="rounded-full border border-line-2 px-1.5 leading-5 hover:border-line-hover hover:text-ink">
                              {l.sizeId === null ? t("allSizes") : t("thisSize")}
                            </button>
                          )}
                          {replaced && <span className="text-season-ink">· {t("effectReplace", { from: pick(c, "name", locale), to: pick(shown, "name", locale) })}</span>}
                          {added > 0 && <span className="text-season-ink">· +{fmtQty(added, c.baseUnit, t, { big: false })}</span>}
                        </span>
                      </span>
                    </span>
                    <span className="flex items-center gap-2 md:order-none">
                      <motion.button type="button" whileTap={{ scale: 0.88 }} onClick={() => setQty(l, l.qty - stepFor(c.baseUnit, l.qty))} aria-label="−" className="flex size-8 items-center justify-center rounded-[8px] border border-line-strong bg-field-2 text-ink">
                        <Minus className="size-3.5" aria-hidden />
                      </motion.button>
                      <QtyInput key={`${l.key}:${qty}`} qty={qty} label={pick(shown, "name", locale)} onSave={(v) => setQty(l, v)} />
                      <span className="text-[11px] text-ink-4">{baseUnitLabel(shown.baseUnit, t)}</span>
                      <motion.button type="button" whileTap={{ scale: 0.88 }} onClick={() => setQty(l, l.qty + stepFor(c.baseUnit, l.qty))} aria-label="+" className="flex size-8 items-center justify-center rounded-[8px] border border-line-strong bg-field-2 text-ink">
                        <Plus className="size-3.5" aria-hidden />
                      </motion.button>
                    </span>
                    <span className="hidden text-[13px] text-ink-2 md:block">
                      <bdi>{unitCostLabel(shown.costMf, shown.baseUnit, t, locale)}</bdi>
                    </span>
                    <span className="text-[14px] font-bold">
                      <bdi>{money3(cost, locale)}</bdi>
                    </span>
                    <button type="button" onClick={() => edit(lines.filter((x) => x.key !== l.key))} aria-label={t("remove")} className="hidden size-7 items-center justify-center rounded-full text-ink-4 hover:bg-danger-soft hover:text-danger-ink md:flex">
                      <X className="size-4" aria-hidden />
                    </button>
                  </motion.div>
                );
              })}
            </AnimatePresence>
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
              {adding ? (
                <div className="flex w-full max-w-md items-end gap-2">
                  <ItemPicker
                    autoFocus
                    className="flex-1"
                    items={catalog}
                    value={null}
                    onChange={(id) => {
                      const c = byId.get(id)!;
                      edit([...lines, { key: k(), sizeId: null, itemId: id, qty: c.baseUnit === "pcs" ? 1 : 10 }]);
                      setAdding(false);
                    }}
                  />
                  <Button variant="ghost" size="sm" onClick={() => setAdding(false)}>
                    {t("cancel")}
                  </Button>
                </div>
              ) : (
                <button type="button" onClick={() => setAdding(true)} className="h-10 rounded-control border border-dashed border-line-3 px-3.5 text-[13px] text-ink hover:border-line-hover">
                  {t("addIngredient")}
                </button>
              )}
              <span className="text-[15px] font-bold">
                <bdi>{t(/coffee|tea|chocolate|frapp|mojito|juice|drink|seasonal/i.test(p.categoryEn) ? "cupCost" : "unitCost", { cost: money3(totalCost, locale) })}</bdi>
              </span>
            </div>
          </div>

          {p.sizes.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 rounded-tile border border-line bg-sheet px-4 py-3">
              <Copy className="size-4 text-ink-3" aria-hidden />
              <span className="text-[13px] text-ink-2">{t("copySize", { from: pick(p.sizes[0], "name", locale), to: pick(p.sizes[Math.max(1, sizeIdx)], "name", locale) })}</span>
              <NumField ariaLabel={t("factor")} value={factor} onChange={setFactor} className="w-28" suffix="×" />
              <Button variant="secondary" size="sm" onClick={copy} disabled={busy || dirty}>
                {t("confirm")}
              </Button>
            </div>
          )}

          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-tile border border-line bg-sheet px-4 py-3.5">
              <p className="text-[14px] font-bold">{t("optionsEffect")}</p>
              <p className="mt-0.5 text-[12px] text-ink-4">{t("optionsHint")}</p>
              <div className="mt-3 flex max-h-[300px] flex-col gap-2 overflow-y-auto">
                {effectOptions.length === 0 && <p className="text-[13px] text-ink-3">{t("noEffects")}</p>}
                {effectOptions.map((o) => {
                  const on = mods.includes(o.id);
                  const effs = effects.filter((e) => e.optionId === o.id);
                  return (
                    <div key={o.id} className={cn("flex items-stretch gap-1 rounded-card border transition-colors", on ? "border-season bg-season-surface" : "border-line-2 bg-field")}>
                      <button type="button" aria-pressed={on} onClick={() => setMods((v) => (on ? v.filter((x) => x !== o.id) : [...v, o.id]))} className="flex min-h-12 flex-1 flex-col items-start gap-0.5 px-3 py-2 text-start">
                        <span className="text-[13px] font-semibold">
                          {pick(o, "name", locale)}
                          {o.price > 0 && <bdi className="text-ink-3"> (+{formatMoney(o.price, locale)})</bdi>}
                        </span>
                        <span className="text-[12px] text-ink-2">{effs.map((e) => describeEffect(e, byId, t, locale)).join(" · ")}</span>
                      </button>
                      <button type="button" onClick={() => setEditOpt(o)} aria-label={t("editEffects", { name: pick(o, "name", locale) })} className="flex w-11 items-center justify-center text-ink-4 hover:text-ink">
                        <Pencil className="size-4" aria-hidden />
                      </button>
                    </div>
                  );
                })}
              </div>
              {allOptions.length > effectOptions.length && (
                <select
                  aria-label={t("add")}
                  value=""
                  onChange={(e) => {
                    const o = allOptions.find((x) => x.id === Number(e.target.value));
                    if (o) setEditOpt(o);
                  }}
                  className="mt-2 h-10 w-full rounded-control border border-dashed border-line-3 bg-transparent px-2 text-[13px] text-ink-2"
                >
                  <option value="">{t("add")} …</option>
                  {allOptions
                    .filter((o) => !effectOptions.includes(o))
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {pick(o, "name", locale)}
                      </option>
                    ))}
                </select>
              )}
            </div>
            <div className="rounded-tile border border-line bg-sheet px-4 py-3.5">
              {prep ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[14px] font-bold">{t("prepTitle", { name: pick(prep.output, "name", locale) })}</p>
                    <span className="shrink-0 rounded-full bg-season-soft px-2 py-0.5 text-[11px] text-season-ink">{t("subRecipe")}</span>
                  </div>
                  <p className="mt-0.5 text-[12px] text-ink-4">{t("prepYield", { qty: fmtQty(prep.yieldQty, prep.output.baseUnit, t) })}</p>
                  <div className="mt-3 flex flex-col gap-1.5 text-[13px]">
                    {prep.lines.map((l) => (
                      <div key={l.itemId} className="flex justify-between gap-2">
                        <span>{pick(l.item, "name", locale)}</span>
                        <bdi className="text-ink-2">
                          {fmtQty(l.qty, l.item.baseUnit, t, { big: false })} · {money3(l.costFils, locale).replace(/ ?د\.أ|JD ?/g, "")}
                        </bdi>
                      </div>
                    ))}
                    <div className="flex justify-between border-t border-line pt-2 font-bold">
                      <span>{t("costPerUnitOf", { unit: baseUnitLabel(prep.output.baseUnit, t) })}</span>
                      <bdi>{money3(prep.unitCostMf / 1000, locale)}</bdi>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-[14px] font-bold">{t("tabPreps")}</p>
                  <p className="mt-1 text-[13px] text-ink-3">{preps.map((x) => pick(x.output, "name", locale)).join(" · ")}</p>
                  <Link href="/admin/recipes?tab=preps" className="mt-3 inline-flex h-10 items-center rounded-control border border-line-3 px-3 text-[13px] hover:border-line-hover">
                    {t("tabPreps")}
                  </Link>
                </>
              )}
            </div>
          </div>
        </section>

        <aside className="flex flex-col gap-3">
          <div className="rounded-tile border border-line bg-sheet p-[18px] text-center">
            <p className="text-[13px] text-ink-3">{t("marginTitle")}</p>
            <div className="relative mx-auto mt-3 size-[170px]">
              <svg width="170" height="170" viewBox="0 0 170 170" aria-hidden className="-rotate-90">
                <circle cx="85" cy="85" r="70" fill="none" strokeWidth="14" className="stroke-control" />
                <motion.circle
                  cx="85"
                  cy="85"
                  r="70"
                  fill="none"
                  strokeWidth="14"
                  strokeLinecap="round"
                  stroke={good ? "#0E7A43" : "#C8561F"}
                  initial={false}
                  animate={{ strokeDasharray: `${(circ * Math.max(0, Math.min(1, m.marginPct / 100))).toFixed(1)} ${circ.toFixed(1)}` }}
                  transition={{ type: "spring", stiffness: 120, damping: 14 }}
                />
              </svg>
              <div className="absolute inset-0 grid place-items-center">
                <div>
                  <motion.p key={Math.round(m.marginPct)} initial={{ scale: 0.9 }} animate={{ scale: 1 }} className={cn("tabular text-[38px] leading-none font-bold transition-colors", good ? "text-success-ink" : "text-season-ink")}>
                    {Math.round(Math.max(0, m.marginPct))}%
                  </motion.p>
                  <p className="mt-1 text-[12px] text-ink-3">{t("foodCost", { pct: `${Math.round(m.foodCostPct)}%` })}</p>
                </div>
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-2.5 rounded-tile border border-line bg-sheet p-4 text-[14px]">
            <Row label={t("sellPrice")} value={formatMoney(price, locale)} />
            <Row label={t("priceExTax")} value={money3(m.priceExTax, locale)} />
            <Row label={t("materialCost")} value={money3(totalCost, locale)} />
            <div className="flex justify-between border-t border-line pt-2.5 font-bold">
              <span>{t("profitPer")}</span>
              <bdi className="text-success-ink">{money3(m.profit, locale)}</bdi>
            </div>
          </div>
          <p className="rounded-tile border border-action/30 bg-action-soft px-4 py-3.5 text-[13px] leading-7 text-ink-soft">{t("recipeInfo")}</p>
        </aside>
      </div>

      {editOpt && (
        <EffectEditor
          option={editOpt}
          effects={effects.filter((e) => e.optionId === editOpt.id)}
          catalog={catalog}
          recipeItems={[...new Set(lines.map((l) => l.itemId))]}
          onClose={() => setEditOpt(null)}
          onSaved={(saved) => {
            setEffects([...effects.filter((e) => e.optionId !== editOpt.id), ...saved]);
            setEditOpt(null);
          }}
        />
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-ink-3">{label}</span>
      <bdi>{value}</bdi>
    </div>
  );
}

function describeEffect(e: Effect, byId: Map<number, CatalogItem>, t: ReturnType<typeof useT<keyof (typeof invDict)["ar"]>>, locale: "ar" | "en") {
  const it = byId.get(e.itemId);
  const name = it ? pick(it, "name", locale) : "?";
  if (e.kind === "add") return t("effectAdd", { qty: it ? fmtQty(e.qty ?? 0, it.baseUnit, t, { big: false }) : String(e.qty), item: name });
  const from = e.replacesItemId ? byId.get(e.replacesItemId) : undefined;
  const fromName = from ? pick(from, "name", locale) : "?";
  if (e.qty === 0) return t("effectRemove", { item: fromName });
  if (e.qty == null) return `${t("effectReplace", { from: fromName, to: name })} · ${t("effectSameQty")}`;
  return t("effectReplaceQty", { from: fromName, to: name, qty: it ? fmtQty(e.qty, it.baseUnit, t, { big: false }) : String(e.qty) });
}

function EffectEditor({ option, effects, catalog, recipeItems, onClose, onSaved }: { option: Opt; effects: Effect[]; catalog: CatalogItem[]; recipeItems: number[]; onClose: () => void; onSaved: (e: Effect[]) => void }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useAdminApi();
  const [rows, setRows] = useState(effects.map((e) => ({ kind: e.kind, itemId: e.itemId as number | null, replacesItemId: e.replacesItemId, qty: e.qty == null ? "" : String(e.qty) })));
  const [applyAll, setApplyAll] = useState(true);
  const recipeCatalog = catalog.filter((c) => recipeItems.includes(c.id));
  const save = async () => {
    const body = { applyToSame: applyAll, effects: rows.filter((r) => r.itemId).map((r) => ({ kind: r.kind, itemId: r.itemId!, replacesItemId: r.kind === "replace" ? r.replacesItemId : null, qty: r.qty === "" ? null : Number(r.qty) })) };
    const out = await call<{ effects: Effect[] }>(`/api/inventory/option-effects/${option.id}`, { method: "PUT", body, success: t("saved"), refresh: false });
    if (out) onSaved(out.effects);
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("editEffects", { name: pick(option, "name", locale) })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} className="flex-1">
            {t("cancel")}
          </Button>
          <Button onClick={save} loading={busy} className="flex-1">
            {t("save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {rows.map((r, i) => (
          <div key={i} className="flex flex-col gap-2 rounded-card border border-line bg-field p-3">
            <div className="flex items-center gap-2">
              {(["add", "replace"] as const).map((kind) => (
                <button key={kind} type="button" aria-pressed={r.kind === kind} onClick={() => setRows(rows.map((x, j) => (j === i ? { ...x, kind } : x)))} className={cn("h-9 rounded-full border px-3 text-[13px] font-semibold", r.kind === kind ? "border-season bg-season text-white" : "border-line-3 text-ink-2")}>
                  {kind === "add" ? t("kindAdd") : t("kindReplace")}
                </button>
              ))}
              <button type="button" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={t("remove")} className="ms-auto flex size-9 items-center justify-center rounded-full text-ink-4 hover:text-danger-ink">
                <X className="size-4" aria-hidden />
              </button>
            </div>
            {r.kind === "replace" && (
              <label className="flex flex-col gap-1 text-sm font-semibold text-ink-2">
                {t("replaces")}
                <select value={r.replacesItemId ?? ""} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, replacesItemId: Number(e.target.value) || null } : x)))} className="h-11 rounded-control border border-line bg-field px-2 text-[14px] text-ink">
                  <option value="">—</option>
                  {recipeCatalog.map((c) => (
                    <option key={c.id} value={c.id}>
                      {pick(c, "name", locale)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <ItemPicker items={catalog} value={r.itemId} onChange={(id) => setRows(rows.map((x, j) => (j === i ? { ...x, itemId: id } : x)))} label={t("item")} />
            <NumField label={r.kind === "replace" ? `${t("qty")} (${t("sameQty")} = —)` : t("qty")} value={r.qty} onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, qty: v } : x)))} />
          </div>
        ))}
        <button type="button" onClick={() => setRows([...rows, { kind: "add", itemId: null, replacesItemId: null, qty: "" }])} className="h-11 rounded-control border border-dashed border-line-3 text-[13px] text-ink hover:border-line-hover">
          {t("addLine")}
        </button>
        <div className="flex items-center justify-between gap-3">
          <span className="text-[14px]">{t("applyToSame")}</span>
          <Switch checked={applyAll} onChange={setApplyAll} label={t("applyToSame")} />
        </div>
      </div>
    </Dialog>
  );
}

// --- margins report ----------------------------------------------------------------------------

type SortKey = "name" | "price" | "cost" | "margin" | "food";

function MarginsTable({ products }: { products: ProductRow[] }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "margin", dir: 1 });
  const [q, setQ] = useState("");
  const rows = useMemo(() => {
    const flat = products
      .filter((p) => p.hasRecipe)
      .flatMap((p) => p.sizes.map((z) => ({ p, z, name: pick(p, "name", locale), size: z.id ? pick(z, "name", locale) : "" })));
    const s = q.trim().toLowerCase();
    const filtered = s ? flat.filter((r) => r.name.toLowerCase().includes(s) || r.p.nameEn.toLowerCase().includes(s)) : flat;
    const val = (r: (typeof flat)[number]) => (sort.key === "name" ? r.name : sort.key === "price" ? r.z.price : sort.key === "cost" ? r.z.cost : sort.key === "margin" ? r.z.marginPct : r.z.foodCostPct);
    return filtered.sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      return (typeof va === "string" ? va.localeCompare(vb as string, locale) : (va as number) - (vb as number)) * sort.dir;
    });
  }, [products, sort, q, locale]);
  const head = (key: SortKey, label: string) => (
    <button type="button" onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1 }))} className={cn("inline-flex items-center gap-1 text-start", sort.key === key && "text-ink")}>
      {label}
      <ArrowDownUp className="size-3" aria-hidden />
    </button>
  );
  return (
    <section className="overflow-hidden rounded-tile border border-line bg-sheet">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <p className="text-[13px] text-ink-3">{t("marginsHint")}</p>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("search")} className="h-10 w-56 rounded-full border border-line bg-field px-4 text-[14px] text-ink focus:outline-none" />
      </div>
      <div className="grid grid-cols-[2.4fr_1fr_1fr_1fr_1.4fr] gap-3 border-b border-line px-4 py-2.5 text-[12px] text-ink-4">
        {head("name", t("colProduct"))}
        {head("price", t("colPrice"))}
        {head("cost", t("colCost"))}
        {head("food", t("colFoodCost"))}
        {head("margin", t("colMargin"))}
      </div>
      <div className="max-h-[640px] overflow-y-auto">
        {rows.map(({ p, z, name, size }) => {
          const low = z.marginPct < 65;
          return (
            <Link key={`${p.id}-${z.id}`} href={`/admin/recipes?product=${p.id}`} className="grid grid-cols-[2.4fr_1fr_1fr_1fr_1.4fr] items-center gap-3 border-b border-line px-4 py-2.5 text-[14px] transition-colors hover:bg-control/50">
              <span className="min-w-0">
                <span className="block truncate font-semibold">{name}</span>
                {size && <span className="block text-[11px] text-ink-4">{size}</span>}
              </span>
              <bdi className="tabular">{formatMoney(z.price, locale)}</bdi>
              <bdi className="tabular text-ink-2">{money3(z.cost, locale)}</bdi>
              <span className="tabular text-ink-2">{Math.round(z.foodCostPct)}%</span>
              <span className="flex items-center gap-2">
                <span className="block h-1.5 flex-1 overflow-hidden rounded-full bg-control">
                  <span className={cn("block h-full rounded-full", low ? "bg-season" : "bg-action")} style={{ width: `${Math.max(2, Math.min(100, z.marginPct))}%` }} />
                </span>
                <span className={cn("tabular w-11 text-end font-bold", low ? "text-season-ink" : "text-success-ink")}>{Math.round(z.marginPct)}%</span>
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

// --- prep recipes ------------------------------------------------------------------------------

function PrepsPanel({ preps, catalog, openPrep }: { preps: Prep[]; catalog: CatalogItem[]; openPrep: number | null }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<{ outputItemId: number | null; yieldQty: string; note: string; lines: { itemId: number | null; qty: string }[] } | null>(() => {
    if (!openPrep) return null;
    const p = preps.find((x) => x.outputItemId === openPrep);
    if (p) return { outputItemId: p.outputItemId, yieldQty: String(p.yieldQty), note: p.note ?? "", lines: p.lines.map((l) => ({ itemId: l.itemId, qty: String(l.qty) })) };
    const out = catalog.find((c) => c.id === openPrep);
    return { outputItemId: openPrep, yieldQty: out?.baseUnit === "pcs" ? "12" : "1000", note: "", lines: [{ itemId: null, qty: "" }] };
  });
  const shown = q.trim() ? preps.filter((p) => p.output.nameAr.includes(q.trim()) || p.output.nameEn.toLowerCase().includes(q.trim().toLowerCase())) : preps;
  const { call, busy } = useAdminApi();
  const save = async () => {
    if (!editing?.outputItemId) return;
    const ok = await call(`/api/inventory/preps/${editing.outputItemId}`, { method: "PUT", body: { yieldQty: Number(editing.yieldQty), note: editing.note || null, lines: editing.lines.filter((l) => l.itemId && Number(l.qty) > 0).map((l) => ({ itemId: l.itemId!, qty: Number(l.qty) })) }, success: t("saved") });
    if (ok) setEditing(null);
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("search")} className="h-10 min-w-[220px] flex-1 rounded-full border border-line bg-field px-4 text-[14px] text-ink focus:outline-none md:max-w-xs" />
        <Button onClick={() => setEditing({ outputItemId: null, yieldQty: "1000", note: "", lines: [{ itemId: null, qty: "" }] })}>{t("newPrep")}</Button>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {shown.map((p, i) => (
          <motion.div key={p.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.sheet, delay: Math.min(i, 12) * 0.05 }} className="rounded-tile border border-line bg-sheet px-4 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[15px] font-bold">{pick(p.output, "name", locale)}</p>
              <button type="button" onClick={() => setEditing({ outputItemId: p.outputItemId, yieldQty: String(p.yieldQty), note: p.note ?? "", lines: p.lines.map((l) => ({ itemId: l.itemId, qty: String(l.qty) })) })} aria-label={t("edit")} className="flex size-9 items-center justify-center rounded-full text-ink-3 hover:bg-control hover:text-ink">
                <Pencil className="size-4" aria-hidden />
              </button>
            </div>
            <p className="text-[12px] text-ink-4">
              {t("prepYield", { qty: fmtQty(p.yieldQty, p.output.baseUnit, t) })}
              {p.note ? ` · ${p.note}` : ""}
            </p>
            <div className="mt-3 flex flex-col gap-1.5 text-[13px]">
              {p.lines.map((l) => (
                <div key={l.itemId} className="flex justify-between gap-2">
                  <span>{pick(l.item, "name", locale)}</span>
                  <bdi className="text-ink-2">
                    {fmtQty(l.qty, l.item.baseUnit, t, { big: false })} · {money3(l.costFils, locale)}
                  </bdi>
                </div>
              ))}
              <div className="flex justify-between border-t border-line pt-2 font-bold">
                <span>{t("costPerUnitOf", { unit: baseUnitLabel(p.output.baseUnit, t) })}</span>
                <bdi>{money3(p.unitCostMf / 1000, locale)}</bdi>
              </div>
            </div>
          </motion.div>
        ))}
      </div>
      {editing && (
        <Dialog
          open
          onClose={() => setEditing(null)}
          title={t("tabPreps")}
          footer={
            <>
              <Button variant="secondary" onClick={() => setEditing(null)} className="flex-1">
                {t("cancel")}
              </Button>
              <Button onClick={save} loading={busy} disabled={!editing.outputItemId || !(Number(editing.yieldQty) > 0)} className="flex-1">
                {t("save")}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <ItemPicker items={catalog} value={editing.outputItemId} onChange={(id) => setEditing({ ...editing, outputItemId: id })} label={t("outputItem")} />
            <NumField label={t("yieldQty")} value={editing.yieldQty} onChange={(v) => setEditing({ ...editing, yieldQty: v })} />
            {editing.lines.map((l, i) => (
              <div key={i} className="flex items-end gap-2">
                <ItemPicker className="flex-1" items={catalog} value={l.itemId} onChange={(id) => setEditing({ ...editing, lines: editing.lines.map((x, j) => (j === i ? { ...x, itemId: id } : x)) })} />
                <NumField className="w-28" value={l.qty} onChange={(v) => setEditing({ ...editing, lines: editing.lines.map((x, j) => (j === i ? { ...x, qty: v } : x)) })} ariaLabel={t("qty")} />
              </div>
            ))}
            <button type="button" onClick={() => setEditing({ ...editing, lines: [...editing.lines, { itemId: null, qty: "" }] })} className="h-11 rounded-control border border-dashed border-line-3 text-[13px]">
              {t("addLine")}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
