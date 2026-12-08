import type { Metadata } from "next";
import { findAnimationFiles } from "@/components/menu/animation-files";
import { CustomerApp } from "@/components/menu/customer-app";
import { isAppError } from "@/server/errors";
import { getDefaultBranch, getMenu, getStoreBranch, listBranches } from "@/server/menu";
import { getSettings } from "@/server/settings";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "المنيو" };

/** Browse-only menu (no table): same look, product details, no cart. ?branch=<slug> picks the branch. */
export default async function MenuPage({ searchParams }: { searchParams: Promise<{ branch?: string; preview?: string }> }) {
  const { branch: slug, preview } = await searchParams;
  const branch = slug
    ? await getStoreBranch(slug).catch((err) => {
        if (isAppError(err)) return getDefaultBranch();
        throw err;
      })
    : await getDefaultBranch();
  const [menu, settings, branches, animations] = await Promise.all([getMenu({ branchId: branch.id }), getSettings(), listBranches(), findAnimationFiles()]);
  return (
    <CustomerApp
      key={branch.id}
      mode={preview ? "preview" : "browse"}
      token={null}
      initialMenu={menu}
      initialView={null}
      branch={{ id: branch.id, slug: branch.slug, nameAr: branch.nameAr, nameEn: branch.nameEn }}
      branches={branches.map((b) => ({ slug: b.slug, nameAr: b.nameAr, nameEn: b.nameEn }))}
      taxRate={settings.taxRate}
      animations={animations}
      pickupUrl={branch.pickupActive && branch.pickupToken ? `/p/${branch.pickupToken}` : null}
    />
  );
}
