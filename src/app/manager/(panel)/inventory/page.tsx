import { InventoryPage } from "@/panel/inventory";

export const dynamic = "force-dynamic";

export default function Page({ searchParams }: { searchParams: Parameters<typeof InventoryPage>[0]["searchParams"] }) {
  return <InventoryPage panel="manager" searchParams={searchParams} />;
}
