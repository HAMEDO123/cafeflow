import { OrdersPage } from "@/panel/orders";

export const dynamic = "force-dynamic";

export default function Page({ searchParams }: { searchParams: Parameters<typeof OrdersPage>[0]["searchParams"] }) {
  return <OrdersPage panel="manager" searchParams={searchParams} />;
}
