import { StockPortal } from "@/panel/stock-portal";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ receive?: string }> }) {
  const n = Number((await searchParams).receive);
  return <StockPortal portal="stock" focus={Number.isInteger(n) && n > 0 ? n : null} />;
}
