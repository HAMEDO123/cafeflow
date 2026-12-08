import type { Metadata } from "next";
import { DayReportPage } from "@/panel/day-report";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Day report" };

export default function Page({ searchParams }: { searchParams: Parameters<typeof DayReportPage>[0]["searchParams"] }) {
  return <DayReportPage panel="manager" searchParams={searchParams} />;
}
