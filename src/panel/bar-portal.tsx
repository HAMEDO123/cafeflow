import { asc, eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { BarApp } from "@/components/bar/bar-app";
import { BarLogin } from "@/components/bar/bar-login";
import { PinDevice } from "@/components/portal/pin-device";
import { db } from "@/db";
import { categories } from "@/db/schema";
import { actorFromSession, getSession } from "@/server/auth";
import { barBoard } from "@/server/bar";
import { branchOfLink, deviceBranch } from "@/server/device-branch";
import { getBranch, listBranches } from "@/server/menu";

/** Barista portal. /bar/<branch> is the bar tablet's own link; /bar goes to the device's branch, or asks. */
export async function BarPortal({ slug }: { slug?: string }) {
  if (slug === undefined) {
    const mine = await deviceBranch();
    if (mine) redirect(`/bar/${mine.slug}`);
  }
  const fixed = slug === undefined ? null : await branchOfLink(slug);
  if (slug !== undefined && !fixed) notFound();

  const session = await getSession("bar");
  if (!session || session.branchId === null || (fixed && session.branchId !== fixed.id)) {
    const sites = (fixed ? [fixed] : await listBranches()).map((b) => ({ id: b.id, nameAr: b.nameAr, nameEn: b.nameEn, kind: b.kind }));
    return (
      <>
        {fixed && <PinDevice slug={fixed.slug} />}
        <BarLogin sites={sites} fixed={fixed !== null} />
      </>
    );
  }
  const [branch, cats, board] = await Promise.all([
    getBranch(session.branchId),
    db.select({ id: categories.id, nameAr: categories.nameAr, nameEn: categories.nameEn }).from(categories).where(eq(categories.active, true)).orderBy(asc(categories.sort), asc(categories.id)),
    barBoard(actorFromSession(session)),
  ]);
  return (
    <>
      {fixed && <PinDevice slug={fixed.slug} />}
      <BarApp key={branch.id} session={{ name: session.name }} branch={{ id: branch.id, nameAr: branch.nameAr, nameEn: branch.nameEn }} categories={cats} initial={board} />
    </>
  );
}
