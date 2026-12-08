import { CountsPage } from "@/panel/counts";

export const dynamic = "force-dynamic";

export default function Page({ searchParams }: { searchParams: Parameters<typeof CountsPage>[0]["searchParams"] }) {
  return <CountsPage panel="manager" searchParams={searchParams} />;
}
