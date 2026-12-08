import { DashboardPage } from "@/panel/dashboard";

export const dynamic = "force-dynamic";

export default function Page({ searchParams }: { searchParams: Parameters<typeof DashboardPage>[0]["searchParams"] }) {
  return <DashboardPage panel="manager" searchParams={searchParams} />;
}
