import { RecipesScreen } from "@/components/inventory/recipes-screen";
import { db } from "@/db";
import { stockItemSites, storageLocations } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getDefaultBranch } from "@/server/menu";
import { getSettings } from "@/server/settings";
import { getRecipe, itemCatalog, listPreps, listRecipeProducts } from "@/server/stock-admin";
import { requireOwnerPage } from "@/server/admin-auth";

export const dynamic = "force-dynamic";

type Search = Promise<{ product?: string; tab?: string; prep?: string }>;

/** Recipes: per-size bill of materials, option effects, prep recipes and the margins report. */
export default async function RecipesPage({ searchParams }: { searchParams: Search }) {
  await requireOwnerPage();
  const sp = await searchParams;
  const [products, catalog, preps, settings, branch] = await Promise.all([listRecipeProducts(), itemCatalog(), listPreps(), getSettings(), getDefaultBranch()]);
  const fallback = products.find((p) => p.nameEn === "Hot Almond Latte") ?? products.find((p) => p.hasRecipe) ?? products[0];
  const productId = products.find((p) => String(p.id) === sp.product)?.id ?? fallback.id;
  const recipe = await getRecipe(productId);
  // Where each item is taken from at the default branch (shown under the ingredient name).
  const locs = await db
    .select({ itemId: stockItemSites.itemId, nameAr: storageLocations.nameAr, nameEn: storageLocations.nameEn })
    .from(stockItemSites)
    .innerJoin(storageLocations, eq(storageLocations.id, stockItemSites.defaultLocationId))
    .where(eq(stockItemSites.branchId, branch.id));
  const tab = sp.tab === "margins" || sp.tab === "preps" ? sp.tab : "recipe";
  return (
    <RecipesScreen
      key={`${productId}-${tab}`}
      tab={tab}
      openPrep={tab === "preps" && sp.prep ? Number(sp.prep) || null : null}
      products={JSON.parse(JSON.stringify(products))}
      catalog={catalog}
      preps={JSON.parse(JSON.stringify(preps))}
      recipe={JSON.parse(JSON.stringify(recipe))}
      locations={Object.fromEntries(locs.map((l) => [l.itemId, { nameAr: l.nameAr, nameEn: l.nameEn }]))}
      taxRate={settings.taxRate}
    />
  );
}
