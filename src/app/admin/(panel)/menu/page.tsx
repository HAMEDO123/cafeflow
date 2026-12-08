import { MenuEditor, type EditorCategory } from "@/components/admin/menu-editor";
import { getMenu, listBranches } from "@/server/menu";
import { requireOwnerPage } from "@/server/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminMenuPage() {
  await requireOwnerPage();
  const [menu, branches] = await Promise.all([getMenu({ branchId: null, includeInactive: true }), listBranches()]);
  const categories: EditorCategory[] = menu.categories.map((c) => ({
    id: c.id,
    nameAr: c.nameAr,
    nameEn: c.nameEn,
    active: c.active,
    products: c.products.map((p) => ({
      id: p.id,
      nameAr: p.nameAr,
      nameEn: p.nameEn,
      price: p.price,
      image: p.image,
      tags: p.tags,
      featured: p.featured,
      active: p.active,
      sizes: p.sizes.length,
      offCount: p.offBranchIds.filter((id) => branches.some((b) => b.id === id)).length,
    })),
  }));
  return <MenuEditor categories={categories} />;
}
