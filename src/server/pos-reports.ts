import "server-only";
import { assertRole, CASH_ROLES, type Actor } from "./actor";
import { invalid } from "./errors";
import { salesReport, type SalesReport } from "./reports";
import { getOpenShift, shiftSummary, type ShiftSummary } from "./shifts";

/**
 * Cashier reports: the branch's sales for a business day (by method, category, top items)
 * plus the cashier's open shift (the X report). The Z report is the closeShift summary.
 */
export type PosReport = { report: SalesReport; shift: ShiftSummary | null };

export async function cashierReport(actor: Actor, date?: string): Promise<PosReport> {
  assertRole(actor, CASH_ROLES);
  if (actor.branchId === null) throw invalid("branch_required", "Choose a branch");
  const [report, open] = await Promise.all([salesReport({ branchId: actor.branchId, from: date, to: date, topLimit: 8 }), getOpenShift(actor.staffId)]);
  return { report, shift: open ? await shiftSummary(open.id) : null };
}
