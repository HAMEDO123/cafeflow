import { ReportsPage } from "@/panel/reports";

export const dynamic = "force-dynamic";

export default function Page({ searchParams }: { searchParams: Parameters<typeof ReportsPage>[0]["searchParams"] }) {
  return <ReportsPage panel="manager" searchParams={searchParams} />;
}
