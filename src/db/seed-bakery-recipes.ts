/**
 * Production (prep) recipes for the central bakery's finished goods, rule-based by type
 * (design/INVENTORY-SPEC.md: "run a prep recipe or produce finished goods").
 *
 * Quantities are per BATCH in base units (g | ml | pcs), for a batch that yields `yieldQty` of the
 * output item. Lines are written per piece (or per whole cake) and scaled by the batch size, so a
 * batch of 12 croissants consumes 12 x the per-piece lines. Eggs are counted in pieces.
 *
 * Variants change the base: keto = almond flour + sweetener, gluten free = GF flour, sugar free =
 * sweetener. Items with no sensible fixed recipe return a reason instead and stay without one.
 */

type Line = [code: string, qty: number];
export type ProductionRecipe = { yieldQty: number; note: string; lines: Line[] };
export type NoProductionRecipe = { reason: string };

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

/** Merges duplicate codes and scales per-unit lines to a batch. */
function batch(yieldQty: number, note: string, perUnit: Line[]): ProductionRecipe {
  const sum = new Map<string, number>();
  for (const [code, qty] of perUnit) sum.set(code, (sum.get(code) ?? 0) + qty);
  return { yieldQty, note, lines: [...sum].filter(([, qty]) => qty > 0).map(([code, qty]) => [code, r4(qty * yieldQty)]) };
}

/** Swaps flour and sugar for the keto / gluten-free / sugar-free variants of a name. */
function variant(name: string, lines: Line[]): Line[] {
  const keto = /keto/.test(name);
  const gf = /gluten free/.test(name);
  const sf = keto || /sugar free/.test(name);
  return lines.map(([code, qty]): Line => {
    if (code === "flour") return [keto ? "almond_flour" : gf ? "flour_gf" : "flour", qty];
    if (code === "sugar" && sf) return ["sweetener", r4(qty * 0.8)];
    if (code === "biscuits" && (keto || gf)) return ["almond_flour", r4(qty * 0.7)];
    return [code, qty];
  });
}

// --- whole cakes (12 slices) ---------------------------------------------------------------------

const SPONGE: Line[] = [["flour", 300], ["sugar", 250], ["eggs", 5], ["butter", 200], ["milk_full", 150], ["baking_powder", 10], ["vanilla_extract", 5]];
const GANACHE: Line[] = [["choc_belgian", 150], ["cream", 150]];
const CREAM_CHEESE_FROSTING: Line[] = [["cream_cheese", 400], ["sugar", 150], ["butter", 60]];
const CHEESECAKE: Line[] = [["biscuits", 200], ["butter", 80], ["cream_cheese", 900], ["sugar", 200], ["eggs", 4], ["cream", 200], ["vanilla_extract", 5]];

function cakeLines(n: string): { lines: Line[]; kind: string } {
  if (/san sebastian/.test(n)) return { kind: "سان سيباستيان", lines: [["cream_cheese", 1000], ["sugar", 250], ["eggs", 6], ["cream", 400], ["flour", 25]] };
  if (/tiramisu/.test(n)) return { kind: "تيراميسو", lines: [["mascarpone", 500], ["cream", 300], ["sugar", 150], ["eggs", 4], ["biscuits", 300], ["beans_espresso", 30], ["cocoa", 20]] };
  if (/cheesecake/.test(n)) {
    const top: Line[] = /blueberry/.test(n) ? [["berries_frozen", 250]] : /lemon/.test(n) ? [["lemons", 3]] : /pomegranate/.test(n) ? [["fruit_mix", 250]] : /pecan/.test(n) ? [["nuts", 150]] : /chocolate/.test(n) ? [["choc_belgian", 200], ["cocoa", 20]] : [];
    return { kind: "تشيز كيك", lines: [...CHEESECAKE, ...top] };
  }
  if (/tart/.test(n)) {
    const shell: Line[] = [["flour", 250], ["butter", 150], ["sugar", 80], ["eggs", 1]];
    if (/lemon/.test(n)) return { kind: "تارت", lines: [...shell, ["lemons", 5], ["eggs", 4], ["sugar", 200], ["butter", 100], ["cream", 100]] };
    return { kind: "تارت", lines: [...shell, ["dates", 300], ["nuts", 150], ["cream", 150], ["choc_belgian", 100]] };
  }
  if (/brownie/.test(n)) return { kind: "براونيز", lines: [["choc_belgian", 300], ["butter", 250], ["sugar", 350], ["eggs", 5], ["flour", 180], ["cocoa", 50]] };
  if (/carrot/.test(n)) return { kind: "كيكة جزر", lines: [["flour", 300], ["sugar", 250], ["eggs", 4], ["veg_oil", 200], ["carrots", 400], ["nuts", 100], ["spice_mix", 5], ["baking_powder", 10], ...CREAM_CHEESE_FROSTING] };
  if (/red velvet/.test(n)) return { kind: "ريد فيلفت", lines: [...SPONGE, ["cocoa", 20], ...CREAM_CHEESE_FROSTING] };
  if (/apple linzer/.test(n)) return { kind: "لينزر", lines: [["flour", 300], ["butter", 200], ["sugar", 150], ["eggs", 2], ["almond_flour", 100], ["fruit_mix", 400], ["spice_mix", 3]] };
  if (/fig/.test(n)) return { kind: "كيكة تين ولوز", lines: [...SPONGE, ["almond_flour", 150], ["figs_dried", 250]] };
  if (/date sesame/.test(n)) return { kind: "كيكة تمر وسمسم", lines: [["flour", 250], ["dates", 300], ["seeds", 50], ["eggs", 4], ["veg_oil", 150], ["baking_powder", 10]] };
  if (/banana/.test(n)) return { kind: "كيكة موز وشوكولاتة", lines: [["flour", 250], ["sugar", 150], ["eggs", 4], ["veg_oil", 120], ["fruit_mix", 300], ["cocoa", 40], ["choc_belgian", 100], ["baking_powder", 10]] };
  if (/poppy/.test(n) || /lemon/.test(n)) return { kind: "كيكة ليمون", lines: [...SPONGE, ["lemons", 3], ...(/poppy/.test(n) ? ([["seeds", 30]] as Line[]) : []), ["sugar", 100]] };
  if (/marble/.test(n)) return { kind: "كيكة رخامية", lines: [...SPONGE, ["cocoa", 40]] };
  if (/coffee/.test(n)) return { kind: "كيكة قهوة", lines: [...SPONGE, ["beans_espresso", 30], ["nuts", 80], ["spice_mix", 2]] };
  if (/ferrero|gianduja|nutella|hazelnut/.test(n)) return { kind: "كيكة شوكولاتة وبندق", lines: [...SPONGE, ["cocoa", 40], ["hazelnut_spread", 250], ["nuts", 60], ...GANACHE] };
  if (/german/.test(n)) return { kind: "جيرمن كيك", lines: [...SPONGE, ["cocoa", 50], ["nuts", 120], ["condensed", 200], ...GANACHE] };
  if (/strawberry/.test(n)) return { kind: "كيكة فراولة", lines: [...SPONGE, ...(/chocolate/.test(n) ? ([["cocoa", 50], ...GANACHE] as Line[]) : []), ["fruit_mix", 300], ["cream", 300]] };
  if (/caramel/.test(n)) return { kind: "كيكة شوكولاتة وكراميل", lines: [...SPONGE, ["cocoa", 50], ["sauce_caramel", 150], ...GANACHE] };
  if (/chocolate/.test(n)) return { kind: "كيكة شوكولاتة", lines: [...SPONGE, ["cocoa", 60], ...GANACHE] };
  if (/mix/.test(n)) return { kind: "كيكة مشكّلة", lines: [...SPONGE, ["fruit_mix", 200], ["cream", 300]] };
  return { kind: "كيكة", lines: [...SPONGE, ["cream", 300]] };
}

// --- pieces ----------------------------------------------------------------------------------------

const CUSTARD: Line[] = [["custard_powder", 8], ["milk_full", 40], ["sugar", 8]];
const COOKIE: Line[] = [["flour", 35], ["butter", 20], ["sugar", 22], ["eggs", 0.25], ["baking_powder", 1], ["vanilla_extract", 0.5]];
const MUFFIN: Line[] = [["flour", 40], ["sugar", 25], ["eggs", 0.4], ["milk_full", 25], ["veg_oil", 15], ["baking_powder", 1.5], ["vanilla_extract", 0.5]];
const CHOUX: Line[] = [["flour", 12], ["butter", 10], ["eggs", 0.5], ["water", 15]];

function cookieExtra(n: string): Line[] {
  if (/nutella/.test(n)) return [["hazelnut_spread", 15]];
  if (/crinkle/.test(n)) return [["cocoa", 8], ["choc_belgian", 10], ["sugar", 5]];
  if (/oat/.test(n)) return [["granola", 20], ["flour", -15]];
  return [["choc_chips", 15]];
}

function muffinExtra(n: string): Line[] {
  if (/blueberry/.test(n)) return [["berries_frozen", 20]];
  if (/caramel/.test(n)) return [["sauce_caramel", 10], ["beans_espresso", 2]];
  if (/double chocolate/.test(n)) return [["cocoa", 6], ["choc_chips", 15]];
  if (/nutella/.test(n)) return [["hazelnut_spread", 20]];
  if (/marble/.test(n)) return [["cocoa", 5]];
  return [["vanilla_extract", 1]];
}

function danishFilling(n: string): Line[] {
  if (/strawberry/.test(n)) return [...CUSTARD, ["fruit_mix", 30]];
  if (/chocolate/.test(n)) return [...CUSTARD, ["choc_belgian", 15]];
  if (/pina colada/.test(n)) return [...CUSTARD, ["fruit_mix", 30], ["cream", 10]];
  if (/pumpkin/.test(n)) return [["pumpkin_puree", 30], ["sugar", 8], ["spice_mix", 1], ["cream_cheese", 10]];
  if (/tiramisu/.test(n)) return [["mascarpone", 30], ["sugar", 6], ["beans_espresso", 3], ["cocoa", 2]];
  return [["cream_cheese", 35], ["sugar", 6], ["vanilla_extract", 0.5]];
}

/** The production recipe of a bakery stock item, or why it has none. */
export function bakeryProductionRecipe(code: string, nameEn: string): ProductionRecipe | NoProductionRecipe {
  const n = nameEn.toLowerCase();

  // Semi-finished doughs and breads (dispatched to the branches as they are).
  if (code === "croissant_dough") return { yieldQty: 40, note: "عجينة مورّقة: 40 حبة بالدفعة (~90 غ للحبة)", lines: [["flour", 2400], ["butter", 1400], ["sugar", 250], ["milk_full", 900], ["water", 300], ["yeast", 40], ["salt", 45], ["eggs", 4]] };
  if (code === "dough_pizza") return { yieldQty: 20, note: "20 كرة عجين (250 غ)", lines: [["flour", 3000], ["water", 1900], ["olive_oil", 60], ["yeast", 15], ["salt", 60], ["sugar", 20]] };
  if (code === "dough_pizza_brown") return { yieldQty: 20, note: "20 كرة عجين أسمر (250 غ)", lines: [["flour_whole", 2000], ["flour", 1000], ["water", 2000], ["olive_oil", 60], ["yeast", 15], ["salt", 60]] };
  if (code === "bagel") return { yieldQty: 24, note: "24 حبة بيغل", lines: [["flour", 2400], ["water", 1400], ["yeast", 25], ["salt", 45], ["sugar", 60], ["seeds", 60]] };
  if (code === "bagel_keto") return { yieldQty: 12, note: "12 بيغل كيتو (عجينة موزاريلا ولوز)", lines: [["almond_flour", 600], ["mozzarella", 500], ["cream_cheese", 100], ["eggs", 4], ["baking_powder", 15]] };
  if (code === "bread_sourdough") return { yieldQty: 20, note: "20 خبزة ساوردو (توست، فوكاشيا، شباتا)", lines: [["flour", 4000], ["water", 2900], ["salt", 80], ["olive_oil", 100]] };
  if (code === "sourdough_loaf") return { yieldQty: 6, note: "6 أرغفة كاملة", lines: [["flour", 3000], ["water", 2200], ["salt", 60]] };

  // Whole cakes: one cake per batch.
  if (code.startsWith("cake_")) {
    const c = cakeLines(n);
    return batch(1, `قالب كامل (12 قطعة) · ${c.kind}`, variant(n, c.lines));
  }

  // Bought-in or made from offcuts: no fixed recipe.
  if (/pack of dates/.test(n)) return { reason: "Bought packed from the supplier; repacked only." };
  if (/cake pop/.test(n)) return { reason: "Made from cake offcuts; no fixed recipe." };

  // Laminated pastries on croissant dough.
  if (/croissant|cruffin|danish|puff pastry|swirls/.test(n)) {
    let per: Line[] = [["croissant_dough", 1]];
    if (/almond croissant/.test(n)) per.push(["almond_flour", 25], ["butter", 10], ["sugar", 10], ["eggs", 0.2], ["nuts", 5]);
    else if (/flat croissant/.test(n)) per.push(["choc_belgian", 22]);
    else if (/chocolate croissant/.test(n)) per.push(["choc_belgian", 20]);
    else if (/berries/.test(n)) per.push(["berries_frozen", 30], ["cream_cheese", 20], ["sugar", 5]);
    else if (/cruffin/.test(n)) per.push(["hazelnut_spread", 35], ["sugar", 5]);
    else if (/puff pastry/.test(n)) per.push(["fruit_mix", 40], ["almond_flour", 15], ["sugar", 8], ["butter", 8]);
    else if (/swirls/.test(n)) per = [["croissant_dough", 3], ["butter", 30], ["sugar", 30], ["spice_mix", 3]];
    else if (/danish/.test(n)) per.push(...danishFilling(n));
    return batch(12, "12 حبة بالدفعة على عجينة الكرواسون", variant(n, per));
  }

  if (/brioche/.test(n)) return batch(12, "12 حبة بريوش", [["flour", 60], ["butter", 20], ["eggs", 0.5], ["sugar", 10], ["milk_full", 15], ["yeast", 1], ["fruit_mix", 30], ["choc_belgian", 15]]);
  if (/hot dog/.test(n)) return batch(12, "12 حبة", [["flour", 60], ["butter", 10], ["yeast", 1], ["milk_full", 20], ["sausages", 50], ["cheddar", 15], ["eggs", 0.1]]);

  // Cookies.
  if (/cookies pan/.test(n)) return batch(1, "صينية صغيرة", variant(n, [["flour", 200], ["butter", 90], ["sugar", 100], ["eggs", 1], ["baking_powder", 4], ["hazelnut_spread", 100]]));
  if (/mini .*cookies box/.test(n)) return batch(4, "4 علب بالدفعة (12 كوكيز صغيرة بالعلبة)", variant(n, [...COOKIE, ...cookieExtra(n)].map(([c, q]): Line => [c, r4(q * 3)])));
  if (/cookie/.test(n)) return batch(24, "24 كوكيز بالدفعة", variant(n, [...COOKIE, ...cookieExtra(n)]));

  // Muffins.
  if (/muffin/.test(n)) return batch(12, "12 مافن بالدفعة", variant(n, [...MUFFIN, ...muffinExtra(n)]));

  // Brownies and chocolate bars.
  if (/mini brownies box/.test(n)) return batch(4, "4 علب بالدفعة (8 قطع بالعلبة)", variant(n, [["choc_belgian", 70], ["butter", 45], ["sugar", 60], ["eggs", 1], ["flour", 30], ["cocoa", 8]]));
  if (/brownie/.test(n)) return batch(12, "12 قطعة", variant(n, [["choc_belgian", 30], ["butter", 18], ["sugar", 25], ["eggs", 0.5], ["flour", 12], ["cocoa", 4]]));
  if (/almond chocolate cake/.test(n)) return batch(12, "12 قطعة", variant(n, [["almond_flour", 30], ["choc_belgian", 35], ["butter", 15], ["sugar", 15], ["eggs", 0.5], ["nuts", 10]]));

  // Choux, tarts, desserts.
  if (/eclair/.test(n)) return batch(12, "12 إكلير", [...CHOUX, ...CUSTARD, ["choc_belgian", 10]]);
  if (/profiterole/.test(n)) return batch(12, "12 علبة بروفيترول", [...CHOUX.map(([c, q]): Line => [c, q * 2]), ["cream", 30], ["sugar", 6], ["sauce_caramel", 15]]);
  if (/tart/.test(n)) return batch(12, "12 تارت صغيرة", [["flour", 30], ["butter", 18], ["sugar", 10], ["eggs", 0.2], ...CUSTARD, ["fruit_mix", 40]]);
  if (/panna cotta/.test(n)) return batch(12, "12 كاسة", variant(n, [["cream", 100], ["sugar", 12], ["gelatin", 2], ["vanilla_extract", 1], ["berries_frozen", 20]]));
  if (/lazy cake/.test(n)) return batch(12, "12 قطعة", [["biscuits", 40], ["choc_belgian", 25], ["butter", 15], ["condensed", 15], ["cocoa", 4]]);
  if (/energy balls/.test(n)) return batch(12, "12 علبة كرات طاقة", [["dates", 60], ["nuts", 30], ["cocoa", 8]]);

  return { reason: "No rule matched (needs a recipe)." };
}

export const isProductionRecipe = (x: ProductionRecipe | NoProductionRecipe): x is ProductionRecipe => "lines" in x;
