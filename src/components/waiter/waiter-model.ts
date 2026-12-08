import type { Translator } from "@/i18n/define";
import type { TableStatus } from "@/server/tables";

export type TableState = "free" | "pending" | "call" | "accepted" | "ready" | "occupied";

/** One colour per table state; calls and new orders win over the order's own status. */
export function tableState(table: TableStatus): TableState {
  if (table.openCalls.length) return "call";
  if (table.pendingRounds.length) return "pending";
  const status = table.order?.status;
  if (status === "accepted") return "accepted";
  if (status === "ready") return "ready";
  if (status === "pending") return "pending";
  // Guests are seated: served, or paid and closed but their phone still holds the table until it's cleared.
  if (status === "served" || table.occupied) return "occupied";
  return "free";
}

/** Something on the table's open order is still unpaid (the "!" badge on the tile). */
export function tableUnpaid(table: TableStatus): boolean {
  const o = table.order;
  return !!o && o.total - (o.paidTotal - o.refundedTotal) > 0;
}

export const TABLE_STATE_STYLE: Record<TableState, { tile: string; text: string; dot: string }> = {
  free: { tile: "border-line bg-surface text-ink-2", text: "text-ink-3", dot: "bg-line-4" },
  pending: { tile: "border-season bg-season-soft text-ink", text: "text-season-ink", dot: "bg-season" },
  call: { tile: "border-danger bg-danger-surface-2 text-ink", text: "text-danger-ink", dot: "bg-danger" },
  accepted: { tile: "border-info/70 bg-info-soft text-ink", text: "text-info-ink", dot: "bg-info" },
  ready: { tile: "border-action bg-action-soft text-ink", text: "text-success-ink", dot: "bg-action" },
  occupied: { tile: "border-danger/70 bg-danger-surface text-ink", text: "text-danger-ink", dot: "bg-danger" },
};

type TimeKeys = "justNow" | "minutes" | "hours" | "ago";

export function timeAgo(t: Translator<TimeKeys>, at: string | Date, now: number): string {
  const mins = Math.max(0, Math.floor((now - new Date(at).getTime()) / 60_000));
  if (mins < 1) return t("justNow");
  const time = mins < 60 ? t("minutes", { n: mins }) : t("hours", { n: Math.floor(mins / 60) });
  return t("ago", { time });
}
