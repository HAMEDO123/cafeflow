import "server-only";
import { EventEmitter } from "node:events";
import type { CallKind, OrderSource, OrderStatus, PaymentStatus } from "@/db/schema";

/**
 * In-process event bus (single server instance). Every mutation in orders.ts / calls.ts /
 * shifts.ts / menu.ts emits one of these after its transaction commits. /api/stream forwards
 * them to browsers over SSE. Payloads are deliberately small: clients refetch what they show.
 */
export type OrderEventReason =
  | "created"
  | "round_added"
  | "round_accepted"
  | "round_rejected"
  | "items_added"
  | "status"
  | "item_void"
  | "prepared"
  | "discount"
  | "refund";

type OrderBase = {
  branchId: number;
  orderId: string;
  tableId: number | null;
  number: number;
  source: OrderSource;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  /** Drive-thru orders only: the number called out. */
  driveNumber?: number;
};

export type BusEvent =
  | ({ type: "order.created" } & OrderBase)
  | ({ type: "order.updated"; reason: OrderEventReason; round?: number; /** prepared: nothing is left to make */ allMade?: boolean } & OrderBase)
  | ({ type: "order.paid"; paymentId: number; amount: number } & OrderBase)
  | { type: "call.created"; branchId: number; tableId: number; callId: number; kind: CallKind }
  | { type: "call.done"; branchId: number; tableId: number; callId: number; kind: CallKind }
  // A phone claimed a free table with its first QR order, or staff cleared the table.
  | { type: "table.updated"; branchId: number; tableId: number; reason: "claimed" | "cleared" }
  // the branch's drive-thru opened, closed or got a new code
  | { type: "drive.updated"; branchId: number; open: boolean }
  | { type: "feedback.created"; branchId: number; feedbackId: number; rating: number; areas: string[]; number: number }
  | { type: "feedback.updated"; branchId: number; feedbackId: number }
  | { type: "shift.opened"; branchId: number; shiftId: number; staffId: number }
  | { type: "shift.closed"; branchId: number; shiftId: number; staffId: number }
  | { type: "menu.updated"; branchId: number | null }
  // inventory (stock-*.ts). Sales don't emit stock.changed (clients already refetch on order.*);
  // stock.availability fires only when products get hidden or come back.
  | { type: "stock.changed"; branchId: number; itemIds: number[]; reason: StockChangeReason }
  | { type: "stock.availability"; branchId: number; hidden: number[]; shown: number[] }
  | { type: "stock.alert"; branchId: number; alertId: number; locationId: number; temp: number; status: "open" | "resolved" }
  // every fridge reading, in range or not (screens showing temperatures refresh on it)
  | { type: "stock.temp"; branchId: number; locationId: number; temp: number; outOfRange: boolean }
  | { type: "stock.transfer"; branchId: number; transferId: number; fromBranchId: number; toBranchId: number; status: "sent" | "received" | "cancelled" }
  | { type: "stock.count"; branchId: number; countId: number; locationId: number; status: "submitted" | "approved" | "rejected" }
  // the owner asked the branch for a count
  | { type: "stock.request"; branchId: number }
  // a branch manager's order from the central bakery (sent to the branch and to the bakery)
  | { type: "stock.order"; branchId: number; orderBranchId: number; orderId: number; status: "open" | "sent" | "cancelled" }
  // a site's order from a supplier was placed, sent again, received or cancelled
  | { type: "stock.purchase"; branchId: number; orderId: number; status: "ordered" | "received" | "cancelled" }
  // attendance device or manual punch (managers and owner only)
  | { type: "attendance.punch"; branchId: number }
  // a leave / departure request was sent, decided, cancelled or revoked (managers, owner and whoever sent it)
  | { type: "hr.request"; branchId: number; staffId: number; status: "pending" | "approved" | "rejected" | "cancelled" };

export type StockChangeReason = "receive" | "transfer_out" | "transfer_in" | "waste" | "move" | "production" | "count" | "settings";

export type BusEventType = BusEvent["type"];
export type StampedEvent = BusEvent & { id: number; at: string };

type BusState = { emitter: EventEmitter; seq: number };
const g = globalThis as unknown as { __cafeflowBus?: BusState };
// Shared across route handlers, server actions and dev hot reloads.
const state: BusState = (g.__cafeflowBus ??= (() => {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);
  return { emitter, seq: 0 };
})());

export function emit(event: BusEvent): StampedEvent {
  const stamped = { ...event, id: ++state.seq, at: new Date().toISOString() } as StampedEvent;
  state.emitter.emit("event", stamped);
  return stamped;
}

export function emitAll(events: BusEvent[]): void {
  for (const e of events) emit(e);
}

/** Returns an unsubscribe function. */
export function subscribe(listener: (event: StampedEvent) => void): () => void {
  state.emitter.on("event", listener);
  return () => state.emitter.off("event", listener);
}

export function listenerCount(): number {
  return state.emitter.listenerCount("event");
}
