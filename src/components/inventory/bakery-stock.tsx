import { cn } from "@/lib/cn";

/** What the central bakery has, as the screens show it (see bakeryStock() on the server). */
export type BakeryStockItem = { itemId: number; nameAr: string; nameEn: string; category: string; baseUnit: "g" | "ml" | "pcs"; onHand: number; par: number; level: "ok" | "low" | "out"; made: boolean; /** already asked for by open branch orders (order page) */ asked?: number };

type T = { t(key: string, vars?: Record<string, string | number>): string };

/** Grams and millilitres show as kg and L; pieces as they are. */
export const displayQty = (baseUnit: BakeryStockItem["baseUnit"], qty: number) => {
  const v = baseUnit === "pcs" ? qty : qty / 1000;
  return Math.round(Math.max(0, v) * 100) / 100;
};
export const unitKey = (baseUnit: BakeryStockItem["baseUnit"]) => (baseUnit === "pcs" ? "u_pcs" : baseUnit === "g" ? "u_kg" : "u_l");

export const LEVEL_TONE: Record<BakeryStockItem["level"], { dot: string; pill: string }> = {
  ok: { dot: "bg-[#2fbf71]", pill: "bg-action-soft text-success-ink" },
  low: { dot: "bg-warning", pill: "bg-season-soft text-season-ink" },
  out: { dot: "bg-danger", pill: "bg-danger-soft text-danger-ink" },
};

export function LevelPill({ level, t }: { level: BakeryStockItem["level"] } & T) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px] font-bold", LEVEL_TONE[level].pill)} data-level={level}>
      <span className={cn("size-2 rounded-full", LEVEL_TONE[level].dot)} aria-hidden />
      {t(`lvl_${level}`)}
    </span>
  );
}

export const levelCounts = (rows: BakeryStockItem[]) => ({ ok: rows.filter((r) => r.level === "ok").length, low: rows.filter((r) => r.level === "low").length, out: rows.filter((r) => r.level === "out").length });

/** Three tiles: available / low / finished. */
export function LevelSummary({ rows, t }: { rows: BakeryStockItem[] } & T) {
  const n = levelCounts(rows);
  return (
    <div className="grid grid-cols-3 gap-2" data-level-summary>
      {(["ok", "low", "out"] as const).map((l) => (
        <div key={l} className="rounded-tile border border-line bg-surface px-3 py-2.5">
          <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink-2">
            <span className={cn("size-2 rounded-full", LEVEL_TONE[l].dot)} aria-hidden />
            {t(`lvl_${l}`)}
          </p>
          <p className="tabular mt-0.5 text-[24px] leading-tight font-bold">{n[l]}</p>
        </div>
      ))}
    </div>
  );
}

/** Bakery products by type, from their names (the first match wins): moulds, pastry, cookies... */
const BAKERY_TYPES: [string, RegExp][] = [
  ["molds", /^قالب/],
  ["cookies", /كوكي/],
  ["muffins", /مافن|براوني|كيك بوب|ليزي كيك|كيكة/],
  ["pastry", /كرواسون|دانش|باف|بريوش|كرافن|معجنات|ايكلير|إكلير|بروفيتيرول/],
  ["bread", /خبز|رغيف|عجينة|بيغل/],
];
const BAKERY_ORDER = ["molds", "pastry", "cookies", "muffins", "bread", "sweets"];

/** Which group an item shows in: a bakery product type, the bakery's other preparations, or the ingredient's category. */
export function groupKeyOf(r: Pick<BakeryStockItem, "category" | "made" | "nameAr">): string {
  if (r.category === "bakery") return `bakery:${BAKERY_TYPES.find(([, re]) => re.test(r.nameAr))?.[0] ?? "sweets"}`;
  if (r.made) return "made";
  return r.category;
}

const groupRank = (key: string) => (key.startsWith("bakery:") ? BAKERY_ORDER.indexOf(key.slice(7)) : key === "made" ? 50 : 100);

/** Groups in order: bakery products by type, the bakery's other preparations, then each category of ingredients. */
export function groupRows(rows: BakeryStockItem[], t: T["t"]) {
  const groups: { key: string; title: string; rows: BakeryStockItem[] }[] = [];
  for (const r of rows) {
    const key = groupKeyOf(r);
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, title: key.startsWith("bakery:") ? t(`bkType_${key.slice(7)}`) : key === "made" ? t("bkMade") : t(`cat_${key}`), rows: [] }));
    g.rows.push(r);
  }
  return groups.sort((x, y) => groupRank(x.key) - groupRank(y.key));
}

/** Read-only list (the owner, branch stock staff): name, status and quantity. */
export function BakeryStockList({ rows, locale, t, limit }: { rows: BakeryStockItem[]; locale: "ar" | "en"; limit?: number } & T) {
  if (!rows.length) return <p className="py-8 text-center text-ink-3">{t("bkEmpty")}</p>;
  return (
    <div className="flex flex-col gap-4" data-bakery-stock>
      {groupRows(rows, t).map((g) => {
        const list = limit ? g.rows.slice(0, limit) : g.rows;
        return (
          <section key={g.key}>
            <h3 className="mb-1.5 text-[13px] font-bold text-ink-3">
              {g.title} <span className="tabular font-normal">({g.rows.length})</span>
            </h3>
            <ul className="divide-y divide-line rounded-tile border border-line bg-surface">
              {list.map((r) => (
                <li key={r.itemId} className="flex min-h-12 items-center gap-3 px-3.5 py-2" data-item={r.itemId}>
                  <span className={cn("size-2.5 shrink-0 rounded-full", LEVEL_TONE[r.level].dot)} aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{locale === "ar" ? r.nameAr : r.nameEn}</span>
                  <span className={cn("tabular text-[15px] font-bold", r.level === "out" ? "text-danger-ink" : r.level === "low" ? "text-season-ink" : "")}>
                    {displayQty(r.baseUnit, r.onHand)} <span className="text-[12px] font-medium text-ink-3">{t(unitKey(r.baseUnit))}</span>
                  </span>
                  <LevelPill level={r.level} t={t} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
