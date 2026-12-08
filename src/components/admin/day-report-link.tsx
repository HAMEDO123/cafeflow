import { Printer } from "@/components/ui/icons";
import Link from "next/link";

/** Opens the printable day report (sales + stock) for that business day. */
export function DayReportLink({ base, date, branchId, label }: { base: string; date: string; branchId: number | null; label: string }) {
  const qs = new URLSearchParams({ date, ...(branchId ? { branch: String(branchId) } : {}) });
  return (
    <Link href={`${base}/print/day?${qs.toString()}`} data-action="day-report" className="flex min-h-[46px] items-center gap-2 rounded-full border border-line-strong px-4 text-sm font-semibold hover:bg-control">
      <Printer className="size-4" aria-hidden />
      {label}
    </Link>
  );
}
