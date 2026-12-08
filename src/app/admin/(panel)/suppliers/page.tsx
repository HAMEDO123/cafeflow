import { SuppliersScreen } from "@/components/inventory/suppliers-screen";
import { itemCatalog, listReceipts, listSuppliers } from "@/server/stock-admin";
import { requireOwnerPage } from "@/server/admin-auth";

export const dynamic = "force-dynamic";

/** Suppliers: a simple list (name, phone, items) and the receipt history. */
export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ supplier?: string }> }) {
  await requireOwnerPage();
  const sp = await searchParams;
  const supplierId = Number(sp.supplier) || undefined;
  const [suppliers, receipts, catalog] = await Promise.all([listSuppliers(), listReceipts({ supplierId, limit: 40 }), itemCatalog()]);
  return <SuppliersScreen supplierId={supplierId ?? null} data={JSON.parse(JSON.stringify({ suppliers, receipts, catalog }))} />;
}
