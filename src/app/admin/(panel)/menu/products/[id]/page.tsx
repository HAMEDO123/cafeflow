import { notFound } from "next/navigation";
import { ProductEditor } from "@/components/admin/product-editor";
import { getAdminProduct, listCategoriesForAdmin, type AdminProduct } from "@/server/admin-menu";
import { isAppError } from "@/server/errors";
import { listBranches } from "@/server/menu";
import { getSettings } from "@/server/settings";
import { requireOwnerPage } from "@/server/admin-auth";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ category?: string }> };

/** /admin/menu/products/<id> edits a product; /admin/menu/products/new?category=<id> creates one. */
export default async function ProductPage({ params, searchParams }: Props) {
  await requireOwnerPage();
  const { id } = await params;
  const { category } = await searchParams;
  const [categories, branches, settings] = await Promise.all([listCategoriesForAdmin(), listBranches(), getSettings()]);

  let product: AdminProduct | null = null;
  if (id !== "new") {
    const productId = Number(id);
    if (!Number.isInteger(productId) || productId <= 0) notFound();
    product = await getAdminProduct(productId).catch((err) => {
      if (isAppError(err) && err.status === 404) notFound();
      throw err;
    });
  }
  const defaultCategory = categories.find((c) => String(c.id) === category)?.id ?? categories[0]?.id ?? 0;

  return (
    <ProductEditor
      key={product?.id ?? "new"}
      product={product}
      defaultCategoryId={defaultCategory}
      categories={categories}
      branches={branches.map((b) => ({ id: b.id, nameAr: b.nameAr, nameEn: b.nameEn }))}
      featuredSection={settings.featuredSection}
    />
  );
}
