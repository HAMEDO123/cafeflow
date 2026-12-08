"use client";

import { Percent, Search } from "@/components/ui/icons";
import { useMemo, useState } from "react";
import { Dialog } from "@/components/ui";
import { adminDict } from "@/i18n/dictionaries/admin";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { offerPercent, withOffer } from "@/lib/offers";
import type { MenuCategory, MenuProduct } from "@/server/menu";
import { OffersPanel } from "./offers-panel";
import { Switch, useAdminApi } from "./ui";

/**
 * A branch manager's menu: every item, switched on or off at their branch, and offers that run there.
 * Names, prices and photos are the owner's. Changes reach the guest menu and the POS at once.
 */
export function BranchMenu({ categories, branchId, branchName }: { categories: MenuCategory[]; branchId: number; branchName: string }) {
  const t = useT(adminDict);
  const { locale } = useLocale();
  const { call } = useAdminApi();
  const [q, setQ] = useState("");
  const [off, setOff] = useState<Set<number>>(() => new Set(categories.flatMap((c) => c.products.filter((p) => p.offBranchIds.includes(branchId)).map((p) => p.id))));
  const [offersFor, setOffersFor] = useState<MenuProduct | null>(null);
  const [cat, setCat] = useState<number | null>(categories[0]?.id ?? null);
  // one category at a time; a search looks through all of them
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return categories.filter((c) => c.id === cat);
    return categories.map((c) => ({ ...c, products: c.products.filter((p) => p.nameAr.toLowerCase().includes(s) || p.nameEn.toLowerCase().includes(s)) })).filter((c) => c.products.length);
  }, [categories, q, cat]);

  const toggle = async (p: MenuProduct, on: boolean) => {
    setOff((prev) => {
      const next = new Set(prev);
      if (on) next.delete(p.id);
      else next.add(p.id);
      return next;
    });
    const ok = await call(`/api/manager/products/${p.id}/availability`, { method: "PATCH", body: { available: on }, success: on ? t("bmOnNow", { name: pick(p, "name", locale) }) : t("bmOffNow", { name: pick(p, "name", locale) }) });
    if (ok === null)
      setOff((prev) => {
        const next = new Set(prev);
        if (on) next.add(p.id);
        else next.delete(p.id);
        return next;
      });
  };

  return (
    <div className="flex flex-col gap-5" data-branch-menu>
      <label className="relative block">
        <Search className="pointer-events-none absolute inset-y-0 start-3.5 my-auto size-4 text-ink-3" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("bmSearch")} className="h-12 w-full rounded-control border border-line bg-surface ps-10 pe-4 text-[15px] focus:border-line-strong focus:outline-none" />
      </label>
      {!q.trim() && (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label={t("bmCategories")} data-bm-cats>
          {categories.map((c) => {
            const offCount = c.products.filter((p) => off.has(p.id)).length;
            const offerCount = c.products.filter((p) => offerPercent(p.offers, branchId) > 0).length;
            const on = c.id === cat;
            return (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setCat(c.id)}
                className={cn(
                  "flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold transition-colors",
                  on ? "border-season bg-season text-white" : "border-line bg-surface text-ink-2 hover:border-line-strong",
                )}
                data-bm-cat={c.id}
              >
                {pick(c, "name", locale)}
                <span className={cn("tabular text-[11px]", on ? "text-white/80" : "text-ink-4")}>{c.products.length}</span>
                {offCount > 0 && <span className={cn("rounded-full px-1.5 text-[10px] font-bold", on ? "bg-white/25 text-white" : "bg-control text-ink-3")} title={t("bmOffCount", { n: offCount })}>{t("bmOffShort", { n: offCount })}</span>}
                {offerCount > 0 && <span className="rounded-full bg-danger px-1.5 text-[10px] font-black text-white">%</span>}
              </button>
            );
          })}
        </div>
      )}
      {list.map((c) => (
        <section key={c.id} className="rounded-tile border border-line bg-surface">
          <h2 className="border-b border-line px-4 py-3 text-base font-bold">{pick(c, "name", locale)}</h2>
          <ul className="divide-y divide-line">
            {c.products.map((p) => {
              const on = !off.has(p.id);
              const pct = offerPercent(p.offers, branchId);
              return (
                <li key={p.id} className={cn("flex items-center gap-3 px-4 py-2.5", !on && "opacity-60")} data-bm-product={p.id}>
                  <span className="relative size-12 shrink-0 overflow-hidden rounded-xl bg-white">
                    {p.image && <img src={p.image} alt="" className="size-full object-contain" loading="lazy" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold">{pick(p, "name", locale)}</p>
                    <p className="text-xs text-ink-3">
                      {pct > 0 ? (
                        <>
                          <span className="font-bold text-danger-ink">{formatMoney(withOffer(p.price, pct), locale)}</span> <span className="line-through">{formatMoney(p.price, locale)}</span>{" "}
                          <span dir="ltr" className="rounded-full bg-danger px-1.5 text-[10px] font-black text-white">
                            -{pct}%
                          </span>
                        </>
                      ) : (
                        formatMoney(p.price, locale)
                      )}
                      {p.stockOut && <span className="ms-2 font-semibold text-warning">· {t("bmStockOut")}</span>}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOffersFor(p)}
                    className={cn("flex h-10 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold", (p.offers ?? []).length ? "border-season bg-season-soft text-season-ink" : "border-line text-ink-2 hover:bg-control")}
                    data-bm-offers
                  >
                    <Percent className="size-4" aria-hidden />
                    {t("bmOffers")}
                  </button>
                  <Switch checked={on} onChange={(v) => toggle(p, v)} label={t("bmAvailable", { branch: branchName })} />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {list.length === 0 && <p className="py-10 text-center text-ink-3">{t("bmNothing")}</p>}

      <Dialog open={!!offersFor} onClose={() => setOffersFor(null)} title={offersFor ? pick(offersFor, "name", locale) : ""} className="max-w-xl">
        {offersFor && <OffersPanel key={offersFor.id} productId={offersFor.id} basePrice={offersFor.price} branches={[{ id: branchId, nameAr: branchName, nameEn: branchName }]} panel="manager" fixedBranchId={branchId} />}
      </Dialog>
    </div>
  );
}
