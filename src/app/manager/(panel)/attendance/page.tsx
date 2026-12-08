import { HrPage } from "@/panel/hr";

export const dynamic = "force-dynamic";

export default function Page({ searchParams }: { searchParams: Parameters<typeof HrPage>[0]["searchParams"] }) {
  return <HrPage panel="manager" searchParams={searchParams} />;
}
