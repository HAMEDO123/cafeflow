import { FridgesPage } from "@/panel/fridges";

export const dynamic = "force-dynamic";

export default function Page({ searchParams }: { searchParams: Parameters<typeof FridgesPage>[0]["searchParams"] }) {
  return <FridgesPage panel="manager" searchParams={searchParams} />;
}
