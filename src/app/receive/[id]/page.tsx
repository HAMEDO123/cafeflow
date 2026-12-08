import { eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { db } from "@/db";
import { stockTransfers } from "@/db/schema";
import { getSession } from "@/server/auth";

export const dynamic = "force-dynamic";

/**
 * What the QR code on a delivery slip opens. The branch's stock app opens on this shipment to count
 * it in (signing in first if needed); a branch manager already signed in to the panel gets it in
 * Inventory → Transfers.
 */
export default async function ReceivePage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const [t] = await db.select({ id: stockTransfers.id, toBranchId: stockTransfers.toBranchId }).from(stockTransfers).where(eq(stockTransfers.id, id));
  if (!t) notFound();
  const stock = await getSession("stock");
  if (stock?.branchId === t.toBranchId) redirect(`/stock?receive=${id}`);
  const manager = await getSession("manager");
  if (manager && (manager.branchId === t.toBranchId || manager.branchId === null)) redirect(`/manager/inventory?tab=transfers&receive=${id}`);
  redirect(`/stock?receive=${id}`);
}
