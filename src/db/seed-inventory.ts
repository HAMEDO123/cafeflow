/**
 * Inventory part of the seed (design/INVENTORY-SPEC.md, "Seed"). Called by seed.ts after the menu,
 * branches, tables and staff exist. Re-runnable: seed.ts truncates everything first.
 *
 * - The central bakery site (kind=kitchen) and a kitchen staff member (PIN 3579).
 * - Storage locations per site, stock items (ingredients, packaging, bakery finished goods).
 * - Rule-based recipes for every product (or a deliberate "no recipe" with a reason), option
 *   effects (milk alternatives, extra shot, decaf, syrups, extras/removals) and prep recipes.
 * - Opening stock with a few items under par, two out, batches expiring today/tomorrow, one
 *   expired batch, 7 days of usage history, 3 days of temperature logs (one open alert at
 *   midtown's prep fridge), a pending bakery transfer and a pending count.
 *
 * It must not import server-only modules; it writes rows directly and uses the pure stock-math.
 */
import bcrypt from "bcryptjs";
import { eq, sql } from "drizzle-orm";
import { addDays, ammanDate } from "../server/time";
import { outIngredients, purchasePriceToMf, round4 } from "../server/stock-math";
import { bakeryProductionRecipe, isProductionRecipe } from "./seed-bakery-recipes";
import type { Db } from "./index";
import * as s from "./schema";

type Unit = "g" | "ml" | "pcs";
type LocKey = "display" | "milk" | "prep" | "freezer" | "dry" | "bar";
type ItemSpec = {
  code: string;
  ar: string;
  en: string;
  cat: string;
  unit: Unit;
  pu: [string, string, number];
  /** JOD per purchase unit */
  price: number;
  shelf: number | null;
  /** par at midtown, in purchase units */
  par: number;
  loc: LocKey;
  track?: boolean;
  prepared?: boolean;
  /** kept at the bakery and dispatched to branches */
  bakery?: boolean;
};

const KG: [string, string, number] = ["كغ", "kg", 1000];
const L: [string, string, number] = ["لتر", "L", 1000];
const BOTTLE: [string, string, number] = ["زجاجة 750 مل", "750 ml bottle", 750];
const PC: [string, string, number] = ["حبة", "piece", 1];
const CTN1000: [string, string, number] = ["كرتونة 1000", "case of 1000", 1000];

const i = (code: string, ar: string, en: string, cat: string, unit: Unit, pu: [string, string, number], price: number, shelf: number | null, par: number, loc: LocKey, extra: Partial<ItemSpec> = {}): ItemSpec => ({ code, ar, en, cat, unit, pu, price, shelf, par, loc, ...extra });

/** Ingredients, prepared items and packaging (bakery finished goods are generated from the menu). */
const BASE_ITEMS: ItemSpec[] = [
  // coffee
  i("beans_espresso", "بن إسبريسو كافيه فلو (تحميص خاص)", "CafeFlow espresso beans", "coffee", "g", KG, 18, 60, 5, "dry"),
  i("beans_filter", "بن مختص للفلتر", "Specialty filter beans", "coffee", "g", KG, 26, 60, 2, "dry"),
  i("beans_decaf", "بن منزوع الكافيين", "Decaf beans", "coffee", "g", KG, 24, 60, 1, "dry"),
  i("beans_turkish", "بن تركي بالهيل", "Turkish coffee with cardamom", "coffee", "g", KG, 9, 60, 1, "dry"),
  // dairy
  i("milk_full", "حليب طازج كامل الدسم", "Fresh full-fat milk", "dairy", "ml", L, 0.95, 7, 30, "milk"),
  i("milk_skim", "حليب خالي الدسم", "Skimmed milk", "dairy", "ml", L, 0.95, 7, 6, "milk"),
  i("milk_oat", "حليب شوفان", "Oat milk", "dairy", "ml", L, 2.4, 60, 8, "milk"),
  i("milk_almond", "حليب لوز", "Almond milk", "dairy", "ml", L, 2.6, 60, 6, "milk"),
  i("milk_lactose", "حليب خالي من اللاكتوز", "Lactose-free milk", "dairy", "ml", L, 1.5, 14, 4, "milk"),
  i("milk_soy", "حليب صويا", "Soy milk", "dairy", "ml", L, 2.2, 60, 3, "milk"),
  i("milk_coconut", "حليب جوز الهند", "Coconut milk", "dairy", "ml", L, 2.5, 60, 3, "milk"),
  i("cream", "كريمة خفق", "Whipping cream", "dairy", "ml", L, 3.1, 10, 4, "milk"),
  i("condensed", "حليب مكثف محلى", "Sweetened condensed milk", "dairy", "ml", L, 3.2, 180, 3, "bar"),
  i("yogurt", "لبن زبادي", "Yogurt", "dairy", "g", KG, 2.2, 10, 4, "prep"),
  i("labneh", "لبنة", "Labneh", "dairy", "g", KG, 4, 10, 2, "prep"),
  // syrups & sauces
  i("syrup_caramel", "شراب كراميل", "Caramel syrup", "syrup", "ml", BOTTLE, 4.5, 180, 3, "bar"),
  i("syrup_vanilla", "شراب فانيلا", "Vanilla syrup", "syrup", "ml", BOTTLE, 4.5, 180, 3, "bar"),
  i("syrup_hazelnut", "شراب بندق", "Hazelnut syrup", "syrup", "ml", BOTTLE, 4.5, 180, 2, "bar"),
  i("syrup_sugarfree", "شراب خالي من السكر (كراميل، فانيلا، بندق)", "Sugar-free syrups", "syrup", "ml", BOTTLE, 5.5, 180, 2, "bar"),
  i("syrup_flavors", "شراب نكهات (توفي، برالين، قرفة، مكاديميا...)", "Flavour syrups (toffee, praline, cinnamon, macadamia...)", "syrup", "ml", BOTTLE, 4.8, 180, 3, "bar"),
  i("sauce_mocha_dark", "صوص موكا داكن", "Dark mocha sauce", "syrup", "ml", L, 7, 120, 3, "bar"),
  i("sauce_mocha_white", "صوص موكا أبيض", "White mocha sauce", "syrup", "ml", L, 7.5, 120, 2, "bar"),
  i("sauce_caramel", "صوص كراميل للتزيين", "Caramel drizzle", "syrup", "ml", L, 6, 120, 2, "bar"),
  i("puree_fruits", "بيوريه فواكه (فراولة، مانجا، باشن، توت)", "Fruit purées (strawberry, mango, passion, berry)", "syrup", "ml", L, 6.5, 30, 6, "prep"),
  i("frappe_base", "قاعدة فرابيه", "Frappé base powder", "dry", "g", KG, 15, 180, 3, "dry"),
  i("choc_chips", "رقائق شوكولاتة", "Chocolate chips", "chocolate", "g", KG, 9, 180, 1, "dry"),
  // prepared in-house (prep recipes)
  i("syrup_almond", "شراب اللوز (تحضير داخلي)", "Almond syrup (in-house)", "syrup", "ml", L, 3, 7, 2, "prep", { prepared: true, bakery: true }),
  i("syrup_pumpkin", "صوص بمبكن باي (تحضير داخلي)", "Pumpkin pie sauce (in-house)", "syrup", "ml", L, 4, 5, 2, "prep", { prepared: true, bakery: true }),
  i("sauce_pistachio", "صوص فستق (تحضير داخلي)", "Pistachio sauce (in-house)", "syrup", "ml", L, 9, 5, 2, "prep", { prepared: true, bakery: true }),
  i("simple_syrup", "قطر سكر (تحضير داخلي)", "Simple syrup (in-house)", "syrup", "ml", L, 0.6, 14, 4, "bar", { prepared: true, bakery: true }),
  // prep inputs
  i("sugar", "سكر", "Sugar", "dry", "g", KG, 0.9, 365, 10, "dry"),
  i("almond_extract", "خلاصة لوز", "Almond extract", "syrup", "ml", L, 41, 365, 0.5, "dry"),
  i("pumpkin_puree", "بيوريه يقطين", "Pumpkin purée", "produce", "g", KG, 3.5, 30, 2, "dry"),
  i("spice_mix", "بهارات بمبكن سبايس", "Pumpkin spice mix", "dry", "g", KG, 22, 365, 0.5, "dry"),
  i("pistachio_paste", "عجينة فستق", "Pistachio paste", "dry", "g", KG, 28, 180, 1, "dry"),
  i("water", "ماء", "Water", "drinks", "ml", L, 0, null, 0, "bar", { track: false }),
  i("ice", "ثلج", "Ice", "drinks", "g", KG, 0.05, null, 0, "freezer", { track: false }),
  // tea, chocolate, extras
  i("tea_bags", "أكياس شاي متنوعة", "Assorted tea bags", "tea", "pcs", ["علبة 100", "box of 100", 100], 12, 365, 2, "dry"),
  i("chai_conc", "مركّز شاي تشاي", "Chai concentrate", "tea", "ml", L, 6, 30, 3, "bar"),
  i("matcha", "ماتشا", "Matcha powder", "tea", "g", KG, 120, 180, 0.5, "dry"),
  i("choc_powder", "بودرة شوكولاتة", "Chocolate powder", "chocolate", "g", KG, 12, 180, 2, "dry"),
  i("choc_belgian", "شوكولاتة بلجيكية", "Belgian chocolate", "chocolate", "g", KG, 20, 180, 1, "dry"),
  i("nuts", "مكسرات مشكّلة", "Mixed nuts", "dry", "g", KG, 14, 90, 1, "dry"),
  // produce
  i("lemons", "ليمون", "Lemons", "produce", "pcs", ["كرتونة 50", "case of 50", 50], 6, 14, 1, "prep"),
  i("oranges", "برتقال للعصير", "Juice oranges", "produce", "pcs", ["كرتونة 40", "case of 40", 40], 5, 14, 1.5, "prep"),
  i("mint", "نعنع طازج", "Fresh mint", "produce", "g", KG, 3, 4, 1, "prep"),
  i("avocado", "أفوكادو", "Avocado", "produce", "pcs", ["كرتونة 20", "case of 20", 20], 9, 6, 1, "prep"),
  i("tomato", "بندورة", "Tomatoes", "produce", "g", KG, 0.8, 7, 3, "prep"),
  i("salad_greens", "خضار سلطة (خس، جرجير، كيل)", "Salad greens (lettuce, rocket, kale)", "produce", "g", KG, 3, 4, 3, "prep"),
  i("veg_mix", "خضار مشكّلة (فلفل، بصل، زيتون)", "Mixed vegetables (peppers, onion, olives)", "produce", "g", KG, 2.5, 5, 3, "prep"),
  i("mushroom", "فطر", "Mushrooms", "produce", "g", KG, 4, 5, 2, "prep"),
  i("fruit_mix", "فواكه طازجة (موز، فراولة، توت)", "Fresh fruit (banana, strawberry, berries)", "produce", "g", KG, 3.5, 4, 2, "prep"),
  i("quinoa", "كينوا", "Quinoa", "dry", "g", KG, 6, 180, 1, "dry"),
  i("granola", "جرانولا", "Granola", "dry", "g", KG, 7, 90, 1, "dry"),
  // cheese
  i("mozzarella", "جبنة موزاريلا", "Mozzarella", "cheese", "g", KG, 6.5, 14, 5, "prep"),
  i("cheddar", "جبنة شيدر", "Cheddar", "cheese", "g", KG, 7, 21, 2, "prep"),
  i("halloumi", "جبنة حلوم", "Halloumi", "cheese", "g", KG, 8, 21, 2, "prep"),
  i("nabulsi", "جبنة نابلسية", "Nabulsi cheese", "cheese", "g", KG, 6, 21, 2, "prep"),
  i("cream_cheese", "جبنة كريمية", "Cream cheese", "cheese", "g", KG, 6.5, 21, 2, "prep"),
  i("parmesan", "جبنة بارميزان", "Parmesan", "cheese", "g", KG, 16, 60, 1, "prep"),
  i("feta", "جبنة فيتا", "Feta", "cheese", "g", KG, 6, 21, 1, "prep"),
  // meat & protein
  i("chicken", "صدر دجاج مطبوخ", "Cooked chicken breast", "meat", "g", KG, 6.5, 4, 4, "prep"),
  i("cold_cuts", "لحوم باردة (تيركي، روست بيف، بسطرمة)", "Cold cuts (turkey, roast beef, pastrami)", "meat", "g", KG, 9, 10, 2, "prep"),
  i("pepperoni", "ببروني", "Pepperoni", "meat", "g", KG, 10, 30, 1, "prep"),
  i("beef", "شرائح لحم بقري", "Sliced beef", "meat", "g", KG, 12, 4, 1, "prep"),
  i("salmon", "سلمون مدخن", "Smoked salmon", "meat", "g", KG, 28, 10, 0.5, "prep"),
  i("tuna", "تونة", "Tuna", "meat", "g", KG, 8, 180, 1, "dry"),
  i("eggs", "بيض", "Eggs", "meat", "pcs", ["طبق 30", "tray of 30", 30], 3.6, 21, 3, "prep"),
  i("falafel", "عجينة فلافل", "Falafel mix", "meat", "g", KG, 3, 3, 1, "prep"),
  // dry food
  i("zaatar", "زعتر", "Zaatar", "dry", "g", KG, 6, 180, 1, "dry"),
  i("olive_oil", "زيت زيتون", "Olive oil", "dry", "ml", L, 7, 365, 2, "dry"),
  i("sauce_pizza", "صلصة بيتزا", "Pizza sauce", "dry", "g", KG, 2.2, 10, 3, "prep"),
  i("pesto", "صوص بيستو", "Pesto", "dry", "g", KG, 14, 14, 1, "prep"),
  i("pasta_dry", "باستا", "Dry pasta", "dry", "g", KG, 1.6, 365, 3, "dry"),
  i("dressing", "صوص سلطة", "Salad dressing", "dry", "ml", L, 5, 21, 1, "prep"),
  i("truffle_paste", "معجون ترافل", "Truffle paste", "dry", "g", KG, 60, 60, 0.2, "prep"),
  // from the central bakery (semi-finished)
  i("dough_pizza", "عجينة بيتزا بيضاء", "White pizza dough", "bakery", "pcs", PC, 0.25, 30, 30, "freezer", { bakery: true }),
  i("dough_pizza_brown", "عجينة بيتزا أسمر", "Brown pizza dough", "bakery", "pcs", PC, 0.3, 30, 12, "freezer", { bakery: true }),
  i("croissant_dough", "عجينة كرواسون (مجمّدة)", "Croissant dough (frozen)", "bakery", "pcs", PC, 0.28, 30, 40, "freezer", { bakery: true }),
  i("bagel", "بيغل", "Bagel", "bakery", "pcs", PC, 0.25, 3, 20, "display", { bakery: true }),
  i("bagel_keto", "بيغل كيتو", "Keto bagel", "bakery", "pcs", PC, 0.6, 5, 8, "display", { bakery: true }),
  i("bread_sourdough", "خبز ساوردو (توست، فوكاشيا، شباتا)", "Sourdough bread (toast, focaccia, ciabatta)", "bakery", "pcs", PC, 0.3, 3, 20, "display", { bakery: true }),
  i("sourdough_loaf", "رغيف ساوردو كامل", "Whole sourdough loaf", "bakery", "pcs", PC, 1.2, 3, 4, "display", { bakery: true }),
  i("wrap_gf", "تورتيلا خالية من الجلوتين", "Gluten-free tortilla", "bakery", "pcs", PC, 0.45, 30, 10, "freezer"),
  // central bakery raw materials (inputs of the production recipes in seed-bakery-recipes.ts)
  i("flour", "طحين أبيض زيرو", "White flour (00)", "dry", "g", ["كيس 25 كغ", "25 kg sack", 25000], 11, 180, 1, "dry"),
  i("flour_whole", "طحين قمح كامل (أسمر)", "Wholewheat flour", "dry", "g", ["كيس 10 كغ", "10 kg sack", 10000], 7, 180, 0.5, "dry"),
  i("flour_gf", "طحين خالي من الجلوتين", "Gluten-free flour mix", "dry", "g", KG, 4.5, 180, 2, "dry"),
  i("almond_flour", "طحين لوز", "Almond flour", "dry", "g", KG, 12, 120, 3, "dry"),
  i("butter", "زبدة غير مملحة", "Unsalted butter", "dairy", "g", KG, 6.5, 45, 10, "prep"),
  i("yeast", "خميرة فورية", "Instant yeast", "dry", "g", ["علبة 500 غ", "500 g pack", 500], 2.5, 365, 2, "dry"),
  i("salt", "ملح طعام", "Salt", "dry", "g", KG, 0.3, 730, 2, "dry"),
  i("baking_powder", "بيكنج باودر", "Baking powder", "dry", "g", KG, 4, 365, 1, "dry"),
  i("vanilla_extract", "خلاصة فانيلا", "Vanilla extract", "syrup", "ml", L, 30, 365, 0.5, "dry"),
  i("cocoa", "بودرة كاكاو خام", "Cocoa powder", "chocolate", "g", KG, 11, 365, 3, "dry"),
  i("hazelnut_spread", "شوكولاتة بالبندق (نوتيلا)", "Hazelnut chocolate spread", "chocolate", "g", ["سطل 3 كغ", "3 kg tub", 3000], 27, 180, 2, "dry"),
  i("dates", "تمر مجهول", "Medjool dates", "produce", "g", KG, 5, 120, 3, "dry"),
  i("figs_dried", "تين مجفف", "Dried figs", "produce", "g", KG, 8, 180, 1, "dry"),
  i("carrots", "جزر", "Carrots", "produce", "g", KG, 0.7, 14, 4, "prep"),
  i("berries_frozen", "توت مجمّد (فراولة، توت أزرق، توت أحمر)", "Frozen berries", "produce", "g", KG, 4.5, 180, 4, "freezer"),
  i("sweetener", "محلّي إريثريتول (كيتو)", "Erythritol sweetener (keto)", "dry", "g", KG, 9, 365, 2, "dry"),
  i("gelatin", "جيلاتين", "Gelatin", "dry", "g", KG, 25, 365, 0.3, "dry"),
  i("biscuits", "بسكويت شاي", "Tea biscuits", "dry", "g", KG, 2.2, 180, 3, "dry"),
  i("mascarpone", "جبنة ماسكاربوني", "Mascarpone", "cheese", "g", KG, 11, 21, 2, "prep"),
  i("veg_oil", "زيت نباتي", "Vegetable oil", "dry", "ml", L, 1.6, 365, 3, "dry"),
  i("seeds", "سمسم وبذور خشخاش", "Sesame and poppy seeds", "dry", "g", KG, 6, 365, 1, "dry"),
  i("sausages", "نقانق", "Sausages", "meat", "g", KG, 6, 21, 2, "prep"),
  i("custard_powder", "بودرة كاسترد", "Custard powder", "dry", "g", KG, 4, 365, 1, "dry"),
  // packaging
  i("cup_8", "كاسة ورق 8oz", "8oz paper cup", "packaging", "pcs", CTN1000, 45, null, 0.4, "dry"),
  i("cup_12", "كاسة ورق 12oz", "12oz paper cup", "packaging", "pcs", CTN1000, 60, null, 0.4, "dry"),
  i("cup_16", "كاسة ورق 16oz", "16oz paper cup", "packaging", "pcs", CTN1000, 75, null, 0.3, "dry"),
  i("cup_cold_12", "كاسة بلاستيك 12oz (بارد)", "12oz cold cup", "packaging", "pcs", CTN1000, 55, null, 0.3, "dry"),
  i("cup_cold_16", "كاسة بلاستيك 16oz (بارد)", "16oz cold cup", "packaging", "pcs", CTN1000, 70, null, 0.3, "dry"),
  i("lid_hot", "غطا كاسة ساخنة", "Hot cup lid", "packaging", "pcs", CTN1000, 25, null, 0.6, "dry"),
  i("lid_cold", "غطا قبة للبارد", "Cold dome lid", "packaging", "pcs", CTN1000, 30, null, 0.5, "dry"),
  i("sleeve", "كم كرتون للكاسة", "Cup sleeve", "packaging", "pcs", CTN1000, 15, null, 0.5, "dry"),
  i("straw", "شلمونة ورق", "Paper straw", "packaging", "pcs", CTN1000, 10, null, 0.5, "dry"),
  i("bag_paper", "كيس ورق", "Paper bag", "packaging", "pcs", ["رزمة 500", "pack of 500", 500], 25, null, 0.4, "dry"),
  i("box_cake", "علبة كيك", "Cake box", "packaging", "pcs", ["رزمة 50", "pack of 50", 50], 22.5, null, 0.4, "dry", { bakery: true }),
  i("box_food", "علبة أكل (سلطة، باستا)", "Food box (salad, pasta)", "packaging", "pcs", ["رزمة 200", "pack of 200", 200], 40, null, 0.3, "dry"),
  i("bag_coffee", "كيس بن 250غ مع صمام", "250 g coffee bag", "packaging", "pcs", ["رزمة 100", "pack of 100", 100], 25, null, 0.3, "dry"),
  // drinks
  i("water_500", "مياه 500 مل", "Water 500 ml", "drinks", "pcs", ["كرتونة 24", "case of 24", 24], 4.8, 365, 2, "bar"),
  i("sparkling_200", "مياه غازية 200 مل", "Sparkling water 200 ml", "drinks", "pcs", ["كرتونة 24", "case of 24", 24], 7.2, 365, 1, "bar"),
  i("soda_water", "صودا للموهيتو", "Soda water (mojitos)", "drinks", "ml", L, 0.6, 180, 6, "bar"),
  i("soft_drink", "سوفت درنك (سبرايت)", "Soft drink (Sprite)", "drinks", "ml", L, 0.8, 180, 4, "bar"),
];

const SUPPLIERS: { name: string; phone: string; codes: (string | RegExp)[] }[] = [
  { name: "ألبان الريف", phone: "0795551201", codes: ["milk_full", "milk_skim", "milk_lactose", "cream", "yogurt", "labneh", "condensed", "butter", "mascarpone"] },
  { name: "Oatly · بلانت بيست", phone: "0795551202", codes: ["milk_oat", "milk_almond", "milk_soy", "milk_coconut"] },
  { name: "محمصة كافيه فلو", phone: "0795551203", codes: [/^beans_/] },
  { name: "شركة النكهات الأولى", phone: "0795551204", codes: [/^syrup_(caramel|vanilla|hazelnut|sugarfree|flavors)$/, /^sauce_mocha/, "sauce_caramel", "puree_fruits", "frappe_base", "chai_conc", "matcha", "choc_powder", "choc_belgian", "choc_chips", "almond_extract", "spice_mix", "pistachio_paste", "cocoa", "hazelnut_spread", "vanilla_extract", "custard_powder", "gelatin"] },
  { name: "خضار وفواكه السوق المركزي", phone: "0795551205", codes: ["lemons", "oranges", "mint", "avocado", "tomato", "salad_greens", "veg_mix", "mushroom", "fruit_mix", "pumpkin_puree", "carrots", "berries_frozen", "dates", "figs_dried"] },
  { name: "أجبان ولحوم الشرق", phone: "0795551206", codes: ["mozzarella", "cheddar", "halloumi", "nabulsi", "cream_cheese", "parmesan", "feta", "chicken", "cold_cuts", "pepperoni", "beef", "salmon", "eggs", "falafel", "sausages"] },
  { name: "مستودع التغليف", phone: "0795551207", codes: [/^(cup|lid|sleeve|straw|bag|box)_?/] },
  { name: "مواد غذائية الأردن", phone: "0795551208", codes: ["sugar", "tuna", "zaatar", "olive_oil", "sauce_pizza", "pesto", "pasta_dry", "dressing", "truffle_paste", "quinoa", "granola", "nuts", "tea_bags", "water_500", "sparkling_200", "soda_water", "soft_drink", "wrap_gf", "flour", "flour_whole", "flour_gf", "almond_flour", "yeast", "salt", "baking_powder", "sweetener", "biscuits", "veg_oil", "seeds"] },
];

/** Deterministic PRNG so every seed run gives the same stock. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const slug = (t: string) => t.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

/** "Carrot Full Cake" / "Carrot Cake Piece" -> "carrot"; keeps "cheesecake" and "tart". */
function cakeKey(nameEn: string): string {
  return nameEn
    .toLowerCase()
    .replace(/\(pre-order\)/g, "")
    .replace(/gluten free|refined/g, "")
    .replace(/\bfull\b|\bpiece\b|\bcake\b/g, "")
    .replace(/&/g, "and")
    .replace(/\s+/g, " ")
    .trim();
}

const PIECE_RE = /\bpiece\b/i;
const FULL_RE = /\bfull (cake|cheesecake)\b/i;

// --- recipe rules -------------------------------------------------------------------------------

type SizeClass = "R" | "S" | "M" | "L";
type Line = [code: string, qty: number];
type Product = { id: number; nameEn: string; nameAr: string; price: number; cat: string; sizes: { id: number; nameEn: string; price: number }[] };

const sizeClassOf = (nameEn: string): SizeClass => (/large/i.test(nameEn) ? "L" : /medium|10-12/i.test(nameEn) ? "M" : /small|6-8/i.test(nameEn) ? "S" : "R");
const by = (c: SizeClass, s: number, m: number, r = s) => (c === "M" || c === "L" ? m : c === "S" ? s : r);

function drinkLines(p: Product, c: SizeClass): Line[] | null {
  const n = p.nameEn.toLowerCase();
  const cold = /iced|frapp|mojito|juice|cold brew|lemonade|shaken|granita/.test(n) || p.cat === "c3" || p.cat === "c5" || p.cat === "c6" || p.cat === "c9" || p.cat === "c10";
  const out: Line[] = [];
  const add = (code: string, q: number) => q > 0 && out.push([code, q]);
  const cup = () => {
    if (cold) {
      add(c === "M" ? "cup_cold_16" : "cup_cold_12", 1);
      add("lid_cold", 1);
      add("straw", 1);
    } else {
      add(c === "M" ? "cup_16" : c === "S" ? "cup_12" : "cup_8", 1);
      add("lid_hot", 1);
      if (c !== "R") add("sleeve", 1);
    }
  };
  const shot = () => add("beans_espresso", 18);
  const milk = (s: number, m: number, r = s) => add("milk_full", by(c, s, m, r));
  const ice = () => add("ice", by(c, 150, 200));
  const latteMilk = () => (cold ? milk(160, 220) : milk(200, 280, 150));
  const frappe = (coffee: boolean) => {
    add("frappe_base", by(c, 35, 45));
    milk(150, 200);
    add("ice", by(c, 180, 240));
    add("cream", 30);
    if (coffee) shot();
  };

  switch (p.cat) {
    case "c2":
    case "c3":
    case "c4":
    case "c7":
    case "c8":
    case "c9":
    case "c10":
    case "c5":
    case "c6":
      break;
    default:
      return null;
  }

  if (/frapp/.test(n)) {
    const coffee = p.cat === "c5" || /coffee frappe/.test(n);
    frappe(coffee);
    if (/caramel/.test(n)) add("sauce_caramel", by(c, 25, 30));
    if (/chocolate chip/.test(n)) {
      add("choc_chips", by(c, 15, 20));
      add("sauce_mocha_dark", 15);
    }
    if (/mocha/.test(n)) add("sauce_mocha_dark", by(c, 25, 30));
    if (/vanilla/.test(n)) add("syrup_vanilla", by(c, 20, 25));
    if (/matcha/.test(n)) add("matcha", by(c, 4, 6));
    if (/blueberry|mango|passion|strawberry/.test(n)) add("puree_fruits", by(c, 40, 50));
    if (/pumpkin/.test(n)) add("syrup_pumpkin", by(c, 25, 30));
    if (/banoffee/.test(n)) {
      add("sauce_caramel", by(c, 20, 25));
      add("fruit_mix", 30);
    }
  } else if (/mojito/.test(n)) {
    add("mint", by(c, 6, 8));
    add("lemons", 1);
    add("simple_syrup", by(c, 20, 25));
    add("soda_water", by(c, 150, 200));
    ice();
    if (!/classic/.test(n)) add("puree_fruits", by(c, 30, 40));
  } else if (/cold brew bottle/.test(n)) {
    add("beans_filter", 40);
    add("cup_cold_16", 1);
    add("lid_cold", 1);
    return out;
  } else if (/cold brew/.test(n)) {
    add("beans_filter", by(c, 25, 35));
    ice();
  } else if (/v60/.test(n)) {
    add("beans_filter", by(c, 18, 24));
    if (cold) ice();
  } else if (/filter coffee/.test(n)) {
    add("beans_filter", by(c, 15, 20));
  } else if (/turkish/.test(n)) {
    add("beans_turkish", 10);
    add("cup_8", 1);
    return out;
  } else if (n === "espresso" || n === "lungo") {
    shot();
    add("cup_8", 1);
    return out;
  } else if (/espresso macchiato/.test(n)) {
    shot();
    milk(20, 20, 20);
    add("cup_8", 1);
    return out;
  } else if (/cortado/.test(n)) {
    shot();
    milk(60, 60, 60);
  } else if (/flat white/.test(n)) {
    shot();
    milk(150, 150, 150);
  } else if (/americano/.test(n)) {
    shot();
    if (cold) ice();
  } else if (/cappuccino/.test(n)) {
    shot();
    milk(180, 250);
  } else if (/hot chocolate|belgian/.test(n)) {
    if (/belgian/.test(n)) add("choc_belgian", 50);
    else add("choc_powder", /kids/.test(n) ? 20 : by(c, 30, 40));
    milk(200, 280, /kids/.test(n) ? 150 : 200);
  } else if (/steamed milk/.test(n)) {
    milk(220, 300);
  } else if (/chai/.test(n)) {
    add("chai_conc", by(c, 40, 50));
    milk(160, 220);
  } else if (/matcha/.test(n)) {
    add("matcha", by(c, 4, 6));
    if (/coconut/.test(n)) add("milk_coconut", by(c, 160, 220));
    else latteMilk();
    if (/strawberry|blueberry/.test(n)) add("puree_fruits", by(c, 30, 40));
    if (cold) ice();
  } else if (/tchaba|^iced tea$/.test(n)) {
    add("tea_bags", /iced/.test(n) ? by(c, 1, 2) : 1);
    if (cold) {
      add("simple_syrup", by(c, 20, 25));
      ice();
    }
  } else if (/lemon juice|lemonade/.test(n)) {
    add("lemons", by(c, 2, 3));
    if (/ginger/.test(n)) add("soda_water", by(c, 150, 200));
    else add("simple_syrup", by(c, 20, 25));
    ice();
  } else if (/orange/.test(n)) {
    add("oranges", by(c, 3, 4));
    if (/mango|passion/.test(n)) add("puree_fruits", by(c, 30, 40));
    if (/gummy/.test(n)) add("simple_syrup", 15);
  } else if (/latte|macchiato|mocha|shaken/.test(n)) {
    shot();
    if (/mocha/.test(n)) {
      milk(cold ? 140 : 170, cold ? 200 : 240);
      add("sauce_mocha_dark", by(c, 30, 40));
    } else if (/spanish/.test(n)) {
      milk(cold ? 140 : 170, cold ? 200 : 240);
      add("condensed", by(c, 30, 40));
    } else if (/shaken/.test(n)) {
      milk(120, 160);
      add("simple_syrup", by(c, 20, 25));
    } else latteMilk();
    if (/caramel macchiato/.test(n)) {
      add("syrup_vanilla", by(c, 20, 25));
      add("sauce_caramel", by(c, 10, 12));
    }
    if (/almond/.test(n)) add("syrup_almond", by(c, 20, 25));
    if (/pistachio/.test(n)) add("sauce_pistachio", by(c, 25, 30));
    if (/macadamia/.test(n)) add("syrup_flavors", by(c, 20, 25));
    if (/pumpkin/.test(n)) add("syrup_pumpkin", by(c, 25, 30));
    if (cold) ice();
  } else {
    return null;
  }
  cup();
  return out;
}

/** Savoury fillings for croissants, bagels and keto bagels (by product name). */
function fillingLines(n: string): Line[] {
  const f: Line[] = [];
  if (/3 cheese omelette/.test(n)) f.push(["eggs", 2], ["cheddar", 20], ["mozzarella", 20], ["nabulsi", 20]);
  else if (/omelette/.test(n)) f.push(["eggs", 2]);
  if (/avocado/.test(n)) f.push(["avocado", 0.5]);
  if (/labneh/.test(n)) f.push(["labneh", 40]);
  if (/nabulsi/.test(n)) f.push(["nabulsi", 40]);
  if (/sliced egg|egg and cheese/.test(n)) f.push(["eggs", 1]);
  if (/cheddar cheese (croissant|bagel|keto)/.test(n)) f.push(["cheddar", 40]);
  if (/cream cheese (croissant|bagel|keto)/.test(n)) f.push(["cream_cheese", 40]);
  if (/egg and cheese/.test(n)) f.push(["cheddar", 25]);
  if (/halloumi/.test(n)) f.push(["halloumi", 50], ["pesto", 15]);
  if (/salmon/.test(n)) f.push(["salmon", 40], ["cream_cheese", 25]);
  if (/roast beef|turkey/.test(n)) f.push(["cold_cuts", 50], ["cheddar", 25]);
  return f;
}

function pizzaLines(n: string, sizeName: string): Line[] {
  const big = /large/i.test(sizeName);
  const k = big ? 1.4 : 1;
  const f: Line[] = [[/brown/i.test(sizeName) ? "dough_pizza_brown" : "dough_pizza", big ? 1.5 : 1], ["sauce_pizza", Math.round(80 * k)], ["mozzarella", Math.round(110 * k)]];
  const top = (code: string, q: number) => f.push([code, Math.round(q * k)]);
  if (/bufala|burrata/.test(n)) top("mozzarella", 60);
  if (/chicken/.test(n)) top("chicken", 80);
  if (/funghi/.test(n)) top("mushroom", 80);
  if (/pepperoni/.test(n)) top("pepperoni", 60);
  if (/quattro/.test(n)) {
    top("cheddar", 25);
    top("parmesan", 20);
    top("nabulsi", 25);
  }
  if (/three meats/.test(n)) {
    top("cold_cuts", 50);
    top("pepperoni", 30);
  }
  if (/veggie/.test(n)) {
    top("veg_mix", 100);
    top("mushroom", 30);
  }
  if (/truffle/.test(n)) {
    top("mushroom", 60);
    top("truffle_paste", 8);
  }
  // merge duplicates (e.g. mozzarella)
  const m = new Map<string, number>();
  for (const [c, q] of f) m.set(c, (m.get(c) ?? 0) + q);
  return [...m];
}

const MANAQEESH: Record<string, Line[]> = {
  pastrami: [["cold_cuts", 50], ["nabulsi", 60]],
  pesto: [["pesto", 25], ["mozzarella", 70]],
  falafel: [["falafel", 80], ["tomato", 30]],
  "special zaatar": [["zaatar", 25], ["olive_oil", 15], ["tomato", 20]],
  spinach: [["salad_greens", 80], ["olive_oil", 10]],
  "white cheese": [["nabulsi", 100]],
  "zaatar and cheese": [["zaatar", 15], ["nabulsi", 60], ["olive_oil", 8]],
  "egg truffle": [["eggs", 2], ["truffle_paste", 5], ["mozzarella", 50]],
};

const SANDWICH: Record<string, Line[]> = {
  "alfredo chicken": [["chicken", 90], ["cream", 20], ["parmesan", 10]],
  "buffalo chicken": [["chicken", 90], ["cheddar", 20]],
  "halloumi sandwich": [["halloumi", 70], ["tomato", 30]],
  "honey mustard": [["chicken", 90], ["cheddar", 20]],
  "philly steak": [["beef", 90], ["cheddar", 25], ["mushroom", 20]],
  "turkey sandwich": [["cold_cuts", 70], ["cheddar", 20], ["tomato", 20]],
  "tuna sandwich": [["tuna", 80], ["salad_greens", 15]],
  "ricotta": [["cream_cheese", 50], ["salad_greens", 30]],
  "turkey & cheese": [["cold_cuts", 60], ["cheddar", 25]],
  "halloumi & vegetable": [["halloumi", 60], ["veg_mix", 40]],
  "duo protein": [["chicken", 60], ["eggs", 1]],
};

const SALAD: Record<string, Line[]> = {
  "chicken caesar": [["chicken", 100], ["parmesan", 15]],
  "chicken pasta": [["pasta_dry", 70], ["chicken", 80]],
  "beetroot": [["quinoa", 60], ["feta", 30]],
  "quinoa": [["quinoa", 70], ["feta", 30], ["tomato", 30]],
  "rocca": [["parmesan", 20], ["tomato", 30]],
  "kale": [["avocado", 0.5], ["cheddar", 20]],
  "sesame beef": [["beef", 100]],
  "fig & walnut": [["nuts", 25], ["feta", 30], ["fruit_mix", 40]],
  "apple & feta": [["fruit_mix", 50], ["feta", 40]],
};

const COFFEE_BAG: [RegExp, string][] = [
  [/decaf/i, "beans_decaf"],
  [/turkish/i, "beans_turkish"],
  [/dark roast|espresso blend/i, "beans_espresso"],
  [/.*/, "beans_filter"],
];

const firstMatch = <T,>(n: string, table: Record<string, T>): T | null => {
  for (const [k, v] of Object.entries(table)) if (n.includes(k)) return v;
  return null;
};

/** Why some products deliberately have no recipe. */
const NO_RECIPE: { cat: string; test?: RegExp; reason: string }[] = [
  { cat: "c12", reason: "Pre-order cakes: made to order at the central bakery, never sold from branch stock." },
  { cat: "c29", reason: "Coffee tools (V60, grinders, filters): retail hardware, not tracked." },
  { cat: "c27", test: /flowers|gift box|candles/i, reason: "Gift add-ons (flowers, gift box, candles): non-food retail, not tracked." },
];

// --- option effects -----------------------------------------------------------------------------

type Effect = { kind: "add" | "replace"; code: string; replaces?: string; qty?: number | null };

const MILK_BY_CHOICE: Record<string, string> = { opt_25_64: "milk_skim", opt_25_65: "milk_oat", opt_25_66: "milk_soy", opt_25_67: "milk_almond", opt_25_68: "milk_lactose", opt_25_69: "milk_coconut" };
const FLAVOR_BY_CHOICE: Record<string, [string, number]> = {
  opt_38_141: ["syrup_caramel", 20],
  opt_38_142: ["syrup_sugarfree", 20],
  opt_38_153: ["syrup_vanilla", 20],
  opt_38_154: ["syrup_sugarfree", 20],
  opt_38_145: ["syrup_hazelnut", 20],
  opt_38_146: ["syrup_sugarfree", 20],
  opt_38_152: ["syrup_flavors", 20],
  opt_38_151: ["syrup_flavors", 20],
  opt_38_149: ["syrup_flavors", 20],
  opt_38_143: ["syrup_flavors", 20],
  opt_38_144: ["syrup_flavors", 20],
  opt_38_147: ["syrup_flavors", 20],
  opt_38_148: ["syrup_flavors", 20],
  opt_38_150: ["syrup_pumpkin", 20],
  opt_38_156: ["sauce_mocha_white", 25],
  opt_38_161: ["sauce_mocha_dark", 25],
  opt_31_94: ["syrup_vanilla", 15],
  opt_31_96: ["syrup_sugarfree", 15],
  opt_31_444: ["syrup_sugarfree", 15],
  opt_31_445: ["syrup_hazelnut", 15],
  opt_31_446: ["syrup_sugarfree", 15],
  opt_31_447: ["syrup_caramel", 15],
};
const ADD_BY_CHOICE: Record<string, [string, number][]> = {
  opt_45_221: [["beans_espresso", 9]],
  opt_48_226: [["beans_espresso", 9]],
  opt_45_229: [["cream", 30]],
  opt_45_230: [["nuts", 10]],
  opt_49_233: [["cream", 30]],
  opt_49_234: [["nuts", 10]],
  opt_49_235: [["cream", 30], ["nuts", 10]],
  opt_50_243: [["soda_water", 60]],
  opt_56_282: [["tomato", 20]],
  opt_56_295: [["salad_greens", 10]],
  opt_42_177: [["chicken", 60]],
  opt_42_303: [["tomato", 20]],
  opt_42_306: [["cheddar", 25]],
  opt_42_171: [["mozzarella", 15], ["cheddar", 15], ["nabulsi", 15]],
  opt_42_174: [["halloumi", 40]],
  opt_42_304: [["avocado", 0.5]],
  opt_42_305: [["avocado", 0.5]],
  opt_42_164: [["cold_cuts", 40]],
  opt_42_175: [["eggs", 1]],
  opt_42_172: [["cold_cuts", 40]],
  opt_42_176: [["cream_cheese", 25]],
  opt_42_163: [["salmon", 30]],
  opt_43_180: [["cold_cuts", 40]],
  opt_43_182: [["chicken", 60]],
  opt_43_183: [["mozzarella", 50]],
  opt_43_184: [["mushroom", 40]],
  opt_43_186: [["parmesan", 20]],
  opt_43_187: [["sauce_pizza", 50]],
  opt_43_188: [["cold_cuts", 40]],
  opt_43_189: [["pepperoni", 40]],
  opt_43_190: [["cold_cuts", 40]],
  opt_43_191: [["tomato", 20]],
  opt_44_198: [["fruit_mix", 30]],
  opt_44_216: [["sauce_pistachio", 20]],
  opt_44_217: [["cream", 30]],
  opt_44_218: [["nuts", 15]],
};
const REMOVE_BY_CHOICE: Record<string, string> = {
  opt_48_228: "cream",
  opt_25_106: "milk_full",
  opt_23_263: "mozzarella",
  opt_23_264: "sauce_pizza",
  opt_23_53: "mushroom",
  opt_23_59: "pepperoni",
  opt_23_57: "cold_cuts",
  opt_23_58: "cold_cuts",
  opt_23_269: "cheddar",
  opt_23_270: "parmesan",
  opt_12_20: "tomato",
  opt_12_21: "cold_cuts",
  opt_12_22: "cold_cuts",
  opt_12_26: "cheddar",
  opt_12_18: "salad_greens",
};

function effectsFor(choiceId: string): Effect[] {
  if (MILK_BY_CHOICE[choiceId]) return [{ kind: "replace", code: MILK_BY_CHOICE[choiceId], replaces: "milk_full", qty: null }];
  if (choiceId === "opt_45_222" || choiceId === "opt_48_227") return [{ kind: "replace", code: "beans_decaf", replaces: "beans_espresso", qty: null }];
  if (choiceId === "opt_39_128") return [{ kind: "replace", code: "sauce_mocha_white", replaces: "sauce_mocha_dark", qty: null }];
  if (choiceId === "opt_82_448") return [{ kind: "replace", code: "soft_drink", replaces: "soda_water", qty: null }];
  if (choiceId === "opt_20_43") return [{ kind: "replace", code: "dough_pizza_brown", replaces: "dough_pizza", qty: null }];
  if (/^opt_85_46\d$/.test(choiceId)) return [{ kind: "add", code: "tea_bags", qty: 1 }];
  if (REMOVE_BY_CHOICE[choiceId]) return [{ kind: "replace", code: REMOVE_BY_CHOICE[choiceId], replaces: REMOVE_BY_CHOICE[choiceId], qty: 0 }];
  if (FLAVOR_BY_CHOICE[choiceId]) return [{ kind: "add", code: FLAVOR_BY_CHOICE[choiceId][0], qty: FLAVOR_BY_CHOICE[choiceId][1] }];
  if (ADD_BY_CHOICE[choiceId]) return ADD_BY_CHOICE[choiceId].map(([code, qty]) => ({ kind: "add" as const, code, qty }));
  return [];
}

// --- seed ---------------------------------------------------------------------------------------

export const KITCHEN_STAFF = { name: "مخبز 1", pin: "3579" } as const;
export const STOCK_STAFF = { name: "مخزون 1", pin: "4680" } as const;

const STORE_LOCATIONS: { key: LocKey; ar: string; en: string; type: "fridge" | "freezer" | "display" | "dry" | "bar"; min: number | null; max: number | null }[] = [
  { key: "display", ar: "ثلاجة العرض", en: "Display fridge", type: "display", min: 2, max: 5 },
  { key: "milk", ar: "ثلاجة الحليب", en: "Milk fridge", type: "fridge", min: 1, max: 4 },
  { key: "prep", ar: "ثلاجة التحضير", en: "Prep fridge", type: "fridge", min: 1, max: 5 },
  { key: "freezer", ar: "الفريزر", en: "Freezer", type: "freezer", min: -22, max: -16 },
  { key: "dry", ar: "المخزن الجاف", en: "Dry store", type: "dry", min: null, max: null },
  { key: "bar", ar: "البار", en: "Bar", type: "bar", min: null, max: null },
];
const BAKERY_LOCATIONS: { key: LocKey; ar: string; en: string; type: "fridge" | "freezer" | "display" | "dry" | "bar"; min: number | null; max: number | null }[] = [
  { key: "display", ar: "غرفة التبريد", en: "Walk-in chiller", type: "fridge", min: 0, max: 4 },
  { key: "prep", ar: "ثلاجة المخبز", en: "Bakery fridge", type: "fridge", min: 1, max: 4 },
  { key: "freezer", ar: "فريزر المخبز", en: "Bakery freezer", type: "freezer", min: -22, max: -16 },
  { key: "dry", ar: "المخزن الجاف", en: "Dry store", type: "dry", min: null, max: null },
];
const bakeryLoc = (k: LocKey): LocKey => (k === "milk" ? "prep" : k === "bar" ? "dry" : k);

const BRANCH_FACTOR: Record<string, number> = { midtown: 1, hilltop: 0.85, westside: 0.7, downtown: 0.6, campus: 1.3, plaza: 0.8, northside: 0.75, garden: 0.7 };

export type InventorySeedResult = {
  notes: string[];
  noRecipe: { ref: string; nameEn: string; reason: string }[];
  /** Bakery finished goods left without a production recipe, with the reason. */
  bakeryNoRecipe: { code: string; nameEn: string; reason: string }[];
  counts: Record<string, number>;
};

export async function seedInventory(db: Db, opts: { defaultBranchId: number; log?: (m: string) => void }): Promise<InventorySeedResult> {
  const log = opts.log ?? (() => {});
  const notes: string[] = [];
  const rand = prng(20261118);
  const today = ammanDate();
  const now = Date.now();
  const daysAgo = (d: number, hour = 9, minute = 0) => {
    // hh:mm Amman (UTC+3) d days ago
    const base = new Date(`${addDays(today, -d)}T00:00:00Z`).getTime();
    return new Date(base + (hour - 3) * 3600_000 + minute * 60_000);
  };

  // Sites ------------------------------------------------------------------------------------------
  const [bakery] = await db.insert(s.branches).values({ slug: "bakery", nameAr: "المخبز المركزي", nameEn: "Central Bakery", kind: "kitchen", sort: 99, address: "المنطقة الصناعية، عمّان" }).returning();
  const stores = await db.select().from(s.branches).where(eq(s.branches.kind, "store"));
  const midtown = opts.defaultBranchId;
  const staffRows = await db.select().from(s.staff);
  const waiter = staffRows.find((x) => x.role === "waiter")!;
  const cashier = staffRows.find((x) => x.role === "cashier")!;
  const manager = staffRows.find((x) => x.role === "manager")!;
  const [kitchen] = await db
    .insert(s.staff)
    .values({ name: KITCHEN_STAFF.name, role: "kitchen", pinHash: await bcrypt.hash(KITCHEN_STAFF.pin, 10), branchId: bakery.id })
    .returning();
  await db.insert(s.staff).values({ name: STOCK_STAFF.name, role: "stock", pinHash: await bcrypt.hash(STOCK_STAFF.pin, 10), branchId: midtown });

  const locId = new Map<string, number>(); // `${branchId}:${key}`
  const locRows: (typeof s.storageLocations.$inferInsert)[] = [];
  for (const b of stores) STORE_LOCATIONS.forEach((l, sort) => locRows.push({ branchId: b.id, nameAr: l.ar, nameEn: l.en, type: l.type, tempMin: l.min, tempMax: l.max, sort }));
  BAKERY_LOCATIONS.forEach((l, sort) => locRows.push({ branchId: bakery.id, nameAr: l.ar, nameEn: l.en, type: l.type, tempMin: l.min, tempMax: l.max, sort }));
  const insertedLocs = await db.insert(s.storageLocations).values(locRows).returning();
  for (const l of insertedLocs) {
    const list = l.branchId === bakery.id ? BAKERY_LOCATIONS : STORE_LOCATIONS;
    const key = list.find((x) => x.ar === l.nameAr)!.key;
    locId.set(`${l.branchId}:${key}`, l.id);
  }
  const loc = (branchId: number, key: LocKey) => locId.get(`${branchId}:${branchId === bakery.id ? bakeryLoc(key) : key}`)!;

  // Products (from the menu just seeded) -------------------------------------------------------------
  const catRows = await db.select().from(s.categories);
  const layoutKeyByCat = new Map<number, string>();
  {
    const layout = JSON.parse((await import("node:fs")).readFileSync("src/db/seed-data/menu-layout.json", "utf8")) as { categories: { key: string; sections: string[] }[] };
    for (const c of catRows) {
      const k = layout.categories.find((l) => l.sections.join("+") === c.sourceRef)?.key;
      if (k) layoutKeyByCat.set(c.id, k);
    }
  }
  const productRows = await db.select().from(s.products);
  const sizeRows = await db.select().from(s.productSizes);
  const products: (Product & { ref: string; active: boolean })[] = productRows.map((p) => ({
    id: p.id,
    ref: p.sourceRef ?? "",
    nameEn: p.nameEn,
    nameAr: p.nameAr,
    price: p.price,
    active: p.active,
    cat: layoutKeyByCat.get(p.categoryId) ?? "",
    sizes: sizeRows.filter((z) => z.productId === p.id).sort((a, b) => a.sort - b.sort).map((z) => ({ id: z.id, nameEn: z.nameEn, price: z.price })),
  }));

  // Bakery finished goods, generated from the menu ----------------------------------------------------
  const fgSpecs = new Map<string, ItemSpec>();
  const cakeOf = new Map<number, { code: string; fraction: (sizeName: string) => number }>();
  const singleOf = new Map<number, string>();
  const bakeryCats = new Set(["c11", "c13", "c14", "c22", "c23", "c25", "c26"]);
  const fullCakes = products.filter((p) => p.cat === "c11" || p.cat === "c13");
  const fullByKey = new Map(fullCakes.map((p) => [cakeKey(p.nameEn), p]));
  const fullPrice = (p: Product) => (p.sizes.length ? Math.max(...p.sizes.map((z) => z.price)) : p.price);
  for (const p of products) {
    if (!bakeryCats.has(p.cat) && !(p.cat === "c15" && /danish/i.test(p.nameEn)) && !(p.cat === "c16" && /hot dog/i.test(p.nameEn))) continue;
    if (p.cat === "c23" && /wrap/i.test(p.nameEn)) continue;
    const isFull = p.cat === "c11" || p.cat === "c13" || FULL_RE.test(p.nameEn);
    const isPiece = PIECE_RE.test(p.nameEn);
    if (isFull || isPiece) {
      const key = cakeKey(p.nameEn);
      const code = `cake_${slug(key)}`;
      const full = fullByKey.get(key);
      if (!fgSpecs.has(code)) {
        const nameAr = full ? full.nameAr : `قالب ${p.nameAr.replace(/^قطعة\s+/, "")}`;
        const nameEn = full ? full.nameEn.replace(/\s*Full\s+/i, " ").trim() + " (whole)" : p.nameEn.replace(/\s*Piece$/i, "").trim() + " (whole)";
        const costJod = (full ? fullPrice(full) * 0.3 : p.price * 12 * 0.3) / 1000;
        fgSpecs.set(code, i(code, nameAr, nameEn, "bakery", "pcs", ["قالب", "whole cake", 1], Math.round(costJod * 100) / 100, 3, /keto|gluten|sugar free/i.test(p.nameEn) ? 1 : 2, "display", { bakery: true }));
      }
      cakeOf.set(p.id, { code, fraction: (sizeName) => (isPiece ? 1 / 12 : /6-8/.test(sizeName) ? 0.6 : 1) });
    } else {
      const code = `fg_${slug(p.nameEn)}`;
      const retail = p.cat === "c25";
      const shelf = retail ? 90 : /cookie|box|balls|dates|swirls/i.test(p.nameEn) ? 7 : 3;
      fgSpecs.set(code, i(code, p.nameAr, p.nameEn, retail ? "drinks" : "bakery", "pcs", PC, Math.round((p.price * (retail ? 0.55 : 0.3)) / 10) / 100, shelf, retail ? 12 : /box|pack/i.test(p.nameEn) ? 4 : 10, retail ? "dry" : "display", { bakery: !retail }));
      singleOf.set(p.id, code);
    }
  }
  const allSpecs = [...BASE_ITEMS, ...fgSpecs.values()];
  const insertedItems = await db
    .insert(s.stockItems)
    .values(
      allSpecs.map((x) => ({
        code: x.code,
        nameAr: x.ar,
        nameEn: x.en,
        category: x.cat,
        baseUnit: x.unit,
        purchaseUnitAr: x.pu[0],
        purchaseUnitEn: x.pu[1],
        purchaseFactor: x.pu[2],
        costMf: purchasePriceToMf(Math.round(x.price * 1000), x.pu[2]),
        shelfLifeDays: x.shelf,
        isPrepared: !!x.prepared,
        track: x.track ?? true,
      })),
    )
    .returning();
  const item = new Map(insertedItems.map((r) => [r.code!, r]));
  const spec = new Map(allSpecs.map((x) => [x.code, x]));
  const iid = (code: string) => {
    const r = item.get(code);
    if (!r) throw new Error(`Unknown stock item ${code}`);
    return r.id;
  };

  // Prep recipes ------------------------------------------------------------------------------------
  const PREPS: { out: string; yieldQty: number; note: string; lines: Line[] }[] = [
    { out: "syrup_almond", yieldQty: 1000, note: "الدفعة الوحدة بتطلع 1 لتر", lines: [["sugar", 600], ["water", 500], ["almond_extract", 60]] },
    { out: "syrup_pumpkin", yieldQty: 1000, note: "يقطين + سكر + حليب + بهارات", lines: [["pumpkin_puree", 400], ["sugar", 300], ["milk_full", 400], ["spice_mix", 15]] },
    { out: "sauce_pistachio", yieldQty: 1000, note: "عجينة فستق مع حليب مكثف", lines: [["pistachio_paste", 250], ["condensed", 500], ["milk_full", 300]] },
    { out: "simple_syrup", yieldQty: 1000, note: "سكر وماء بنسبة 1:1", lines: [["sugar", 650], ["water", 650]] },
  ];
  // Production recipes for the bakery's finished goods (rule-based by type). Doughs first, so the
  // pastries made from croissant dough are costed from the dough's recipe cost.
  const bakeryNoRecipe: { code: string; nameEn: string; reason: string }[] = [];
  const bakeryGoods = allSpecs.filter((x) => x.bakery && x.cat === "bakery").sort((a, b) => Number(b.code.endsWith("dough")) - Number(a.code.endsWith("dough")));
  for (const g of bakeryGoods) {
    const r = bakeryProductionRecipe(g.code, g.en);
    if (isProductionRecipe(r)) PREPS.push({ out: g.code, yieldQty: r.yieldQty, note: r.note, lines: r.lines });
    else bakeryNoRecipe.push({ code: g.code, nameEn: g.en, reason: r.reason });
  }
  const prepIdOf = new Map<string, number>();
  for (const p of PREPS) {
    const [prep] = await db.insert(s.prepRecipes).values({ outputItemId: iid(p.out), yieldQty: p.yieldQty, note: p.note }).returning();
    prepIdOf.set(p.out, prep.id);
    await db.insert(s.prepRecipeLines).values(p.lines.map(([code, qty]) => ({ prepId: prep.id, itemId: iid(code), qty })));
    // The prepared item's cost is its recipe cost.
    const total = p.lines.reduce((sum, [code, qty]) => sum + qty * item.get(code)!.costMf, 0);
    await db.update(s.stockItems).set({ costMf: Math.round(total / p.yieldQty), isPrepared: true }).where(eq(s.stockItems.id, iid(p.out)));
    item.get(p.out)!.costMf = Math.round(total / p.yieldQty);
  }

  // Recipes -----------------------------------------------------------------------------------------
  const recipeRows: (typeof s.recipeLines.$inferInsert)[] = [];
  const noRecipe: InventorySeedResult["noRecipe"] = [];
  const pushLines = (p: Product, perSize: { sizeId: number | null; lines: Line[] }[]) => {
    // Lines with the same qty in every size become one all-sizes (null) line.
    const merged = new Map<string, number>();
    if (perSize.length > 1) {
      const first = perSize[0].lines;
      for (const [code, qty] of first) if (perSize.every((ps) => ps.lines.some(([c, q]) => c === code && q === qty))) merged.set(code, qty);
    }
    let sort = 0;
    for (const [code, qty] of merged) recipeRows.push({ productId: p.id, sizeId: null, itemId: iid(code), qty, sort: sort++ });
    for (const ps of perSize) {
      for (const [code, qty] of ps.lines) {
        if (merged.get(code) === qty) continue;
        recipeRows.push({ productId: p.id, sizeId: perSize.length > 1 ? ps.sizeId : null, itemId: iid(code), qty: round4(qty), sort: sort++ });
      }
    }
  };
  const sizesOf = (p: Product) => (p.sizes.length ? p.sizes : [{ id: null as number | null, nameEn: "Regular", price: p.price }]);
  for (const p of products) {
    const n = p.nameEn.toLowerCase();
    const skip = NO_RECIPE.find((r) => r.cat === p.cat && (!r.test || r.test.test(p.nameEn)));
    if (skip) {
      noRecipe.push({ ref: p.ref, nameEn: p.nameEn, reason: skip.reason });
      continue;
    }
    const perSize: { sizeId: number | null; lines: Line[] }[] = [];
    for (const z of sizesOf(p)) {
      let lines: Line[] | null = drinkLines(p, sizeClassOf(z.nameEn));
      if (!lines) {
        const cake = cakeOf.get(p.id);
        const single = singleOf.get(p.id);
        if (cake) {
          const fr = cake.fraction(z.nameEn);
          lines = [[cake.code, round4(fr)]];
          if (fr >= 0.5) lines.push(["box_cake", 1]);
        } else if (single) lines = [[single, 1]];
        else if (p.cat === "c15" || p.cat === "c20" || p.cat === "c21") {
          const base = p.cat === "c20" ? "bagel" : p.cat === "c21" ? "bagel_keto" : "croissant_dough";
          lines = [[base, 1], ...fillingLines(n)];
          if (/zaatar croissant/.test(n)) lines.push(["zaatar", 15], ["olive_oil", 5]);
        } else if (p.cat === "c16") {
          if (/sourdough loaf/.test(n)) lines = [["sourdough_loaf", 1]];
          else if (/boiled egg/.test(n)) lines = [["eggs", 2], ["salad_greens", 40], ["bread_sourdough", 1], ["box_food", 1]];
          else lines = [["bread_sourdough", 1], ...(firstMatch(n, SANDWICH) ?? [])];
        } else if (p.cat === "c17") {
          if (/mini/.test(n)) lines = [["dough_pizza", 0.5], ["sauce_pizza", 40], ["mozzarella", /margherita/.test(n) ? 60 : 50], ...(/pepperoni/.test(n) ? ([["pepperoni", 25]] as Line[]) : [])];
          else if (/manousheh/.test(n)) lines = [["dough_pizza", 1], ...(firstMatch(n.replace(" manousheh", ""), MANAQEESH) ?? [])];
          else lines = pizzaLines(n, z.nameEn);
        } else if (p.cat === "c18") {
          lines = [["pasta_dry", 120], ["box_food", 1], ...(/alfredo/.test(n) ? ([["cream", 120], ["parmesan", 20], ["mushroom", 60]] as Line[]) : /rose/.test(n) ? ([["sauce_pizza", 80], ["cream", 50], ["parmesan", 10]] as Line[]) : ([["pesto", 40], ["parmesan", 15]] as Line[]))];
        } else if (p.cat === "c19") {
          lines = [["salad_greens", 120], ["dressing", 30], ["box_food", 1], ...(firstMatch(n, SALAD) ?? [])];
        } else if (p.cat === "c23" && /wrap/.test(n)) {
          lines = [["wrap_gf", 1], ...(/quesadilla/.test(n) ? ([["chicken", 80], ["cheddar", 30]] as Line[]) : /caesar/.test(n) ? ([["chicken", 80], ["parmesan", 10], ["salad_greens", 30]] as Line[]) : ([["halloumi", 70], ["veg_mix", 30]] as Line[]))];
        } else if (p.cat === "c24") {
          if (/chia/.test(n)) lines = [["milk_almond", 150], ["fruit_mix", 50], ["granola", 20], ["cup_cold_12", 1], ["lid_cold", 1]];
          else if (/vegetable meal/.test(n)) lines = [["fruit_mix", 120], ["veg_mix", 80], ["box_food", 1]];
          else lines = [["yogurt", 150], ["granola", 50], ["fruit_mix", 50], ["cup_cold_12", 1], ["lid_cold", 1]];
        } else if (p.cat === "c27") {
          if (/sparkling/.test(n)) lines = [["sparkling_200", 1]];
          else if (/water/.test(n)) lines = [["water_500", 1]];
        } else if (p.cat === "c28") {
          lines = [[COFFEE_BAG.find(([re]) => re.test(p.nameEn))![1], 250], ["bag_coffee", 1]];
        }
      }
      if (!lines || !lines.length) break;
      perSize.push({ sizeId: z.id, lines });
    }
    if (perSize.length !== sizesOf(p).length) {
      noRecipe.push({ ref: p.ref, nameEn: p.nameEn, reason: "No rule matched (needs a recipe)" });
      continue;
    }
    pushLines(p, perSize);
  }
  for (let k = 0; k < recipeRows.length; k += 1000) await db.insert(s.recipeLines).values(recipeRows.slice(k, k + 1000));

  // Option effects ----------------------------------------------------------------------------------
  const optionRows = await db.select({ id: s.options.id, ref: s.options.sourceRef }).from(s.options);
  const effectRows: (typeof s.optionEffects.$inferInsert)[] = [];
  for (const o of optionRows) {
    for (const e of effectsFor(o.ref ?? "")) {
      effectRows.push({ optionId: o.id, kind: e.kind, itemId: iid(e.code), replacesItemId: e.replaces ? iid(e.replaces) : null, qty: e.qty ?? null });
    }
  }
  for (let k = 0; k < effectRows.length; k += 1000) await db.insert(s.optionEffects).values(effectRows.slice(k, k + 1000));

  // Which items each site uses ------------------------------------------------------------------------
  const offRows = await db.select().from(s.productBranchOff);
  const usedAt = new Map<number, Set<number>>(); // branchId -> itemIds
  for (const b of stores) {
    const set = new Set<number>();
    const offIds = new Set(offRows.filter((r) => r.branchId === b.id).map((r) => r.productId));
    for (const r of recipeRows) if (!offIds.has(r.productId)) set.add(r.itemId);
    for (const e of effectRows) set.add(e.itemId);
    usedAt.set(b.id, set);
  }
  const prepInputs = new Set(PREPS.flatMap((p) => p.lines.map(([c]) => iid(c))));
  const bakeryItems = new Set<number>([...allSpecs.filter((x) => x.bakery).map((x) => iid(x.code)), ...prepInputs]);

  // Sites: par + default location -------------------------------------------------------------------
  const siteRows: (typeof s.stockItemSites.$inferInsert)[] = [];
  const parOf = new Map<string, number>(); // `${branch}:${item}`
  for (const b of stores) {
    const f = BRANCH_FACTOR[b.slug] ?? 0.8;
    for (const id of usedAt.get(b.id)!) {
      const r = insertedItems.find((x) => x.id === id)!;
      const sp = spec.get(r.code!)!;
      if (!r.track) continue;
      const unitPar = sp.par * sp.pu[2];
      const par = r.baseUnit === "pcs" ? Math.max(1, Math.round(unitPar * f)) : Math.round(unitPar * f);
      parOf.set(`${b.id}:${id}`, par);
      siteRows.push({ itemId: id, branchId: b.id, par, defaultLocationId: loc(b.id, sp.loc) });
    }
  }
  for (const id of bakeryItems) {
    const r = insertedItems.find((x) => x.id === id)!;
    const sp = spec.get(r.code!)!;
    if (!r.track) continue;
    const par = Math.max(1, Math.round(sp.par * sp.pu[2] * 2.5));
    parOf.set(`${bakery.id}:${id}`, par);
    siteRows.push({ itemId: id, branchId: bakery.id, par, defaultLocationId: loc(bakery.id, sp.loc) });
  }
  for (let k = 0; k < siteRows.length; k += 1000) await db.insert(s.stockItemSites).values(siteRows.slice(k, k + 1000));

  // Suppliers ---------------------------------------------------------------------------------------
  const supplierIdByName = new Map<string, number>();
  for (const sup of SUPPLIERS) {
    const [row] = await db.insert(s.suppliers).values({ name: sup.name, phone: sup.phone }).returning();
    supplierIdByName.set(sup.name, row.id);
    const codes = [...item.keys()].filter((code) => sup.codes.some((c) => (typeof c === "string" ? c === code : c.test(code))));
    if (codes.length) await db.insert(s.supplierItems).values(codes.map((code) => ({ supplierId: row.id, itemId: iid(code) })));
  }

  // Opening stock -----------------------------------------------------------------------------------
  type BatchSpec = { itemId: number; branchId: number; locationId: number; qty: number; costMf: number; expiresOn: string | null; receivedAt: Date; source: string; sourceRef: string | null; move: { type: "receive" | "transfer_in" | "production_in"; refType: string; refId: string; staffId: number | null; note?: string } };
  const batches: BatchSpec[] = [];
  const opening = (branchId: number, code: string, qty: number, o: { key?: LocKey; expiresIn?: number | null; ago?: number; source?: string; ref?: string; refType?: string; type?: BatchSpec["move"]["type"]; staffId?: number | null; note?: string } = {}) => {
    const r = item.get(code)!;
    const sp = spec.get(code)!;
    if (qty <= 0) return;
    const ago = o.ago ?? Math.floor(rand() * 3) + 1;
    const expiresIn = o.expiresIn !== undefined ? o.expiresIn : sp.shelf ? Math.max(1, sp.shelf - ago) : null;
    batches.push({
      itemId: r.id,
      branchId,
      locationId: loc(branchId, o.key ?? sp.loc),
      qty: round4(qty),
      costMf: r.costMf,
      expiresOn: expiresIn === null ? null : addDays(today, expiresIn),
      receivedAt: daysAgo(ago, 8, 30),
      source: o.source ?? "opening",
      sourceRef: o.ref ?? null,
      move: { type: o.type ?? "receive", refType: o.refType ?? "opening", refId: o.ref ?? "opening", staffId: o.staffId ?? manager.id, note: o.note ?? "رصيد افتتاحي" },
    });
  };
  const SPECIAL_C8 = new Set(["syrup_almond", "chai_conc", "milk_oat", "milk_full", "cake_san_sebastian", "cream", "fg_strawberry_danish", "croissant_dough", "beans_espresso", "cup_12"]);
  for (const b of [...stores, bakery]) {
    const ids = b.id === bakery.id ? bakeryItems : usedAt.get(b.id)!;
    for (const id of ids) {
      const r = insertedItems.find((x) => x.id === id)!;
      if (!r.track) continue;
      if (b.id === midtown && SPECIAL_C8.has(r.code!)) continue;
      const par = parOf.get(`${b.id}:${id}`) ?? 0;
      // Bakery-made goods at the branches run lower (they come every morning), so the dispatch plan has work.
      const fromBakery = b.id !== bakery.id && spec.get(r.code!)!.bakery;
      let qty = par * (fromBakery ? 0.55 + rand() * 0.9 : 1.3 + rand() * 1.2);
      if (r.baseUnit === "pcs") qty = Math.round(qty);
      else qty = Math.round(qty / 10) * 10;
      // Perishables come in two batches (older one expires sooner).
      const sp = spec.get(r.code!)!;
      if (sp.shelf && sp.shelf <= 3) opening(b.id, r.code!, qty, { ago: 0 });
      else if (sp.shelf && sp.shelf <= 21 && qty >= 2) {
        const older = r.baseUnit === "pcs" ? Math.round(qty * 0.35) : Math.round((qty * 0.35) / 10) * 10;
        opening(b.id, r.code!, older, { ago: Math.min(sp.shelf - 2, 3) });
        opening(b.id, r.code!, qty - older, { ago: 1 });
      } else opening(b.id, r.code!, qty);
    }
  }
  // midtown story (matches the approved prototypes)
  opening(midtown, "milk_full", 6000, { ago: 5, expiresIn: 1 });
  opening(midtown, "milk_oat", 4000, { ago: 6, expiresIn: 20 });
  opening(midtown, "cream", 2000, { ago: 8, expiresIn: 1 });
  opening(midtown, "cake_san_sebastian", 1, { ago: 2, expiresIn: 0 });
  opening(midtown, "fg_strawberry_danish", 2, { ago: 3, expiresIn: -1 });
  opening(midtown, "fg_strawberry_danish", 6, { ago: 0, expiresIn: 2 });
  opening(midtown, "beans_espresso", 8000, { key: "dry", expiresIn: 45 });
  opening(midtown, "beans_espresso", 1400, { key: "bar", expiresIn: 45 });
  opening(midtown, "cup_12", 740, { key: "dry" });
  opening(midtown, "cup_12", 80, { key: "bar" });
  // syrup_almond and chai_conc stay at 0 at midtown: Hot Almond Latte and Hot Chai Latte get auto-hidden.

  // A received bakery transfer (yesterday 07:30) and a supplier receipt (#4471, yesterday 09:12).
  const [doneTransfer] = await db
    .insert(s.stockTransfers)
    .values({ fromBranchId: bakery.id, toBranchId: midtown, status: "received", sentBy: kitchen.id, sentAt: daysAgo(1, 6, 45), receivedBy: manager.id, receivedAt: daysAgo(1, 7, 30), note: "دفعة الصبح" })
    .returning();
  const tLines: [string, number][] = [["croissant_dough", 64], ["bagel", 24]];
  for (const [code, qty] of tLines) {
    opening(midtown, code, qty, { ago: 1, source: "transfer", ref: String(doneTransfer.id), refType: "transfer", type: "transfer_in", staffId: manager.id, note: "" });
  }
  await db.insert(s.stockTransferLines).values(tLines.map(([code, qty]) => ({ transferId: doneTransfer.id, itemId: iid(code), qtySent: qty, qtyReceived: qty, unitCostMf: item.get(code)!.costMf, expiresOn: addDays(today, spec.get(code)!.shelf! - 1), toLocationId: loc(midtown, spec.get(code)!.loc) })));

  const rif = supplierIdByName.get("ألبان الريف")!;
  const [receipt] = await db.insert(s.stockReceipts).values({ branchId: midtown, supplierId: rif, invoiceNo: "4471", total: 19000, staffId: manager.id, createdAt: daysAgo(1, 9, 12) }).returning();
  opening(midtown, "milk_full", 20000, { ago: 1, expiresIn: 5, source: "receipt", ref: String(receipt.id), refType: "receipt", type: "receive", note: "" });
  const oat = supplierIdByName.get("Oatly · بلانت بيست")!;
  const [receipt2] = await db.insert(s.stockReceipts).values({ branchId: midtown, supplierId: oat, invoiceNo: "4402", total: 30000, staffId: manager.id, createdAt: daysAgo(6, 10, 5) }).returning();

  // Insert batches + their movements.
  const batchIds: number[] = [];
  for (let k = 0; k < batches.length; k += 500) {
    const chunk = batches.slice(k, k + 500);
    const rows = await db
      .insert(s.stockBatches)
      .values(chunk.map((b) => ({ itemId: b.itemId, branchId: b.branchId, locationId: b.locationId, qty: b.qty, costMf: b.costMf, expiresOn: b.expiresOn, receivedAt: b.receivedAt, source: b.source, sourceRef: b.sourceRef })))
      .returning({ id: s.stockBatches.id });
    batchIds.push(...rows.map((r) => r.id));
  }
  const moveRows: (typeof s.stockMovements.$inferInsert)[] = batches.map((b, k) => ({
    itemId: b.itemId,
    branchId: b.branchId,
    locationId: b.locationId,
    batchId: batchIds[k],
    type: b.move.type,
    qty: b.qty,
    unitCostMf: b.costMf,
    refType: b.move.refType,
    refId: b.move.refId,
    staffId: b.move.staffId,
    note: b.move.note || null,
    createdAt: b.move.refType === "opening" ? daysAgo(8, 7) : b.receivedAt,
  }));
  const receiptBatch = batches.findIndex((b) => b.source === "receipt");
  await db.insert(s.stockReceiptLines).values([
    { receiptId: receipt.id, itemId: iid("milk_full"), locationId: loc(midtown, "milk"), qtyPurchase: 20, qtyBase: 20000, unitPrice: 950, costMf: 950, expiresOn: addDays(today, 5), batchId: batchIds[receiptBatch] },
    { receiptId: receipt2.id, itemId: iid("milk_oat"), locationId: loc(midtown, "milk"), qtyPurchase: 6, qtyBase: 6000, unitPrice: 2400, costMf: 2400, expiresOn: addDays(today, 20) },
    { receiptId: receipt2.id, itemId: iid("milk_almond"), locationId: loc(midtown, "milk"), qtyPurchase: 6, qtyBase: 6000, unitPrice: 2600, costMf: 2600, expiresOn: addDays(today, 14) },
  ]);

  // 7 days of usage history (one aggregated "sale" movement per site, item and day; batches already
  // reflect today's balance). Feeds days-of-cover and the 7-day usage bars.
  const weekday = [1.0, 0.85, 0.9, 0.95, 1.0, 1.25, 1.4];
  for (const b of stores) {
    for (const id of usedAt.get(b.id)!) {
      const r = insertedItems.find((x) => x.id === id)!;
      if (!r.track) continue;
      const par = parOf.get(`${b.id}:${id}`) ?? 0;
      if (par <= 0) continue;
      for (let d = 7; d >= 1; d--) {
        const day = daysAgo(d, 14);
        const factor = weekday[new Date(day.getTime() + 3 * 3600_000).getUTCDay()] * (0.8 + rand() * 0.4);
        let used = (par / 2.6) * factor;
        used = r.baseUnit === "pcs" ? Math.max(0, Math.round(used)) : Math.round(used);
        if (used <= 0) continue;
        moveRows.push({ itemId: id, branchId: b.id, locationId: loc(b.id, spec.get(r.code!)!.loc), type: "sale", qty: -used, unitCostMf: r.costMf, refType: "history", refId: addDays(today, -d), createdAt: day });
      }
    }
  }
  // Waste yesterday 23:55: 4 slices of San Sebastian expired (midtown display fridge).
  moveRows.push({ itemId: iid("cake_san_sebastian"), branchId: midtown, locationId: loc(midtown, "display"), type: "waste", qty: -round4(4 / 12), unitCostMf: item.get("cake_san_sebastian")!.costMf, refType: "waste", reason: "expired", staffId: cashier.id, createdAt: daysAgo(1, 23, 55) });
  for (let k = 0; k < moveRows.length; k += 1000) await db.insert(s.stockMovements).values(moveRows.slice(k, k + 1000));

  // Production at the bakery this morning.
  const runs: [string, number][] = [["croissant_dough", 200], ["cake_san_sebastian", 6], ["fg_chocolate_croissant", 40], ["syrup_almond", 4000]];
  for (const [code, qty] of runs) {
    const sp = spec.get(code)!;
    await db.insert(s.productionRuns).values({ branchId: bakery.id, itemId: iid(code), prepId: prepIdOf.get(code) ?? null, qty, locationId: loc(bakery.id, sp.loc), expiresOn: sp.shelf ? addDays(today, sp.shelf) : null, costMf: item.get(code)!.costMf, staffId: kitchen.id, createdAt: daysAgo(0, 6, 30) });
  }

  // Pending dispatch: bakery -> midtown (sent this morning, in transit).
  const [pending] = await db.insert(s.stockTransfers).values({ fromBranchId: bakery.id, toBranchId: midtown, status: "sent", sentBy: kitchen.id, sentAt: daysAgo(0, 7, 10), note: "دفعة الصبح" }).returning();
  const pLines: [string, number][] = [["cake_san_sebastian", 3], ["fg_chocolate_croissant", 12], ["croissant_dough", 40], ["syrup_almond", 2000]];
  for (const [code, qty] of pLines) {
    const id = iid(code);
    const [b] = await db.select().from(s.stockBatches).where(sql`${s.stockBatches.itemId} = ${id} and ${s.stockBatches.branchId} = ${bakery.id} and ${s.stockBatches.qty} > 0`).orderBy(s.stockBatches.expiresOn).limit(1);
    if (b) await db.update(s.stockBatches).set({ qty: round4(Math.max(0, b.qty - qty)) }).where(eq(s.stockBatches.id, b.id));
    await db.insert(s.stockMovements).values({ itemId: id, branchId: bakery.id, locationId: b?.locationId ?? null, batchId: b?.id ?? null, type: "transfer_out", qty: -qty, unitCostMf: item.get(code)!.costMf, refType: "transfer", refId: String(pending.id), staffId: kitchen.id, createdAt: daysAgo(0, 7, 10) });
    await db.insert(s.stockTransferLines).values({ transferId: pending.id, itemId: id, qtySent: qty, unitCostMf: item.get(code)!.costMf, expiresOn: b?.expiresOn ?? null });
  }

  // Temperature logs: 3 days, 08:00 and 20:00, every cold location. midtown's prep fridge drifts up
  // and the latest reading (6.8°) opens an alert. Northside's freezer has no reading since yesterday morning.
  const coldLocs = insertedLocs.filter((l) => l.tempMin !== null);
  const prepC8 = loc(midtown, "prep");
  const northside = stores.find((b) => b.slug === "northside");
  const northsideFreezer = northside ? loc(northside.id, "freezer") : -1;
  const tempRows: (typeof s.tempLogs.$inferInsert)[] = [];
  const staffFor = (branchId: number) => (branchId === bakery.id ? kitchen.id : branchId === midtown ? waiter.id : manager.id);
  for (const l of coldLocs) {
    const mid = (Number(l.tempMin) + Number(l.tempMax)) / 2;
    const slots: Date[] = [];
    for (let d = 2; d >= 0; d--) for (const h of [8, 20]) slots.push(daysAgo(d, h, Math.floor(rand() * 20)));
    const past = slots.filter((t) => t.getTime() < now);
    past.forEach((at, k) => {
      if (l.id === northsideFreezer && at.getTime() > now - 30 * 3600_000) return;
      let t = Math.round((mid + (rand() - 0.5) * (Number(l.tempMax) - Number(l.tempMin)) * 0.6) * 10) / 10;
      const last = k === past.length - 1;
      if (l.id === prepC8 && last) t = 6.8;
      tempRows.push({ locationId: l.id, branchId: l.branchId, temp: t, outOfRange: t < Number(l.tempMin) || t > Number(l.tempMax), staffId: staffFor(l.branchId), createdAt: at });
    });
  }
  const insertedTemps = await db.insert(s.tempLogs).values(tempRows).returning();
  for (const t of insertedTemps.filter((x) => x.outOfRange)) {
    await db.insert(s.tempAlerts).values({ locationId: t.locationId, branchId: t.branchId, logId: t.id, temp: t.temp, createdAt: t.createdAt }).onConflictDoNothing();
  }

  // Pending count: midtown milk fridge, a blind count by the waiter last night.
  const milkLoc = loc(midtown, "milk");
  const atMilk = await db.execute<{ item_id: number; qty: number }>(sql`select item_id, sum(qty)::float8 qty from stock_batches where branch_id = ${midtown} and location_id = ${milkLoc} group by item_id`);
  const countLines = atMilk.rows.map((r) => {
    const code = insertedItems.find((x) => x.id === r.item_id)!.code!;
    const expected = round4(Number(r.qty));
    const counted = code === "milk_full" ? expected - 1200 : code === "milk_almond" ? expected + 500 : expected;
    return { itemId: r.item_id, expectedQty: expected, countedQty: Math.max(0, counted), unitCostMf: item.get(code)!.costMf };
  });
  const variance = countLines.reduce((sum, l) => sum + ((l.countedQty - l.expectedQty) * l.unitCostMf) / 1000, 0);
  const [count] = await db.insert(s.stockCounts).values({ branchId: midtown, locationId: milkLoc, status: "submitted", blind: true, staffId: waiter.id, submittedAt: daysAgo(1, 23, 30), varianceFils: Math.round(variance) }).returning();
  if (countLines.length) await db.insert(s.stockCountLines).values(countLines.map((l) => ({ ...l, countId: count.id })));

  // Auto-hide state (same rule as stock.ts recomputeAvailability).
  const onHand = await db.execute<{ item_id: number; branch_id: number; qty: number }>(sql`select item_id, branch_id, sum(qty)::float8 qty from stock_batches group by 1, 2`);
  const tracked = new Set(insertedItems.filter((x) => x.track).map((x) => x.id));
  const outRows: (typeof s.productStockOut.$inferInsert)[] = [];
  for (const b of stores) {
    const have = new Map(onHand.rows.filter((r) => r.branch_id === b.id).map((r) => [r.item_id, Number(r.qty)]));
    const offIds = new Set(offRows.filter((r) => r.branchId === b.id).map((r) => r.productId));
    for (const p of products) {
      if (offIds.has(p.id) || !p.active) continue;
      const lines = recipeRows.filter((r) => r.productId === p.id).map((r) => ({ itemId: r.itemId, sizeId: r.sizeId ?? null, qty: Number(r.qty) }));
      const culprits = outIngredients(lines, p.sizes.map((z) => z.id), have, tracked);
      if (culprits.length) outRows.push({ productId: p.id, branchId: b.id, itemIds: culprits });
    }
  }
  if (outRows.length) await db.insert(s.productStockOut).values(outRows);

  const counts = {
    stockItems: insertedItems.length,
    bakeryFinishedGoods: fgSpecs.size,
    locations: insertedLocs.length,
    recipeLines: recipeRows.length,
    productsWithRecipe: new Set(recipeRows.map((r) => r.productId)).size,
    optionEffects: effectRows.length,
    batches: batches.length,
    tempLogs: tempRows.length,
    autoHidden: outRows.length,
    bakeryGoods: bakeryGoods.length,
    bakeryWithRecipe: bakeryGoods.length - bakeryNoRecipe.length,
  };
  log(`Inventory: ${counts.stockItems} stock items (${counts.bakeryFinishedGoods} bakery finished goods), ${counts.productsWithRecipe} products with a recipe.`);
  log(`Bakery: ${counts.bakeryWithRecipe} of ${counts.bakeryGoods} bakery items have a production recipe.`);
  return { notes, noRecipe, bakeryNoRecipe, counts };
}
