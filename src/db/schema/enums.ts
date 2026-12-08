import { pgEnum } from "drizzle-orm/pg-core";

/** One job = one portal (src/lib/portals.ts). `stock` = branch stock keeper, `kitchen` = central bakery. */
export const staffRole = pgEnum("staff_role", ["owner", "manager", "cashier", "waiter", "kitchen", "stock", "barista"]);
export const orderSource = pgEnum("order_source", ["qr", "pos"]);
/** "delivery": from a delivery app (Talabat, Careem); "pickup": ordered ahead from a phone, collected (and paid) at the counter. */
export const orderType = pgEnum("order_type", ["dine_in", "takeaway", "drive_thru", "delivery", "pickup"]);
/** The delivery app a "delivery" order came from (its own order number is orders.external_ref). */
export const deliveryApp = pgEnum("delivery_app", ["talabat", "careem"]);
export const orderStatus = pgEnum("order_status", [
  "pending",
  "accepted",
  "ready",
  "served",
  "closed",
  "cancelled",
]);
/** `refunded` = everything that was collected has been refunded. */
export const paymentStatus = pgEnum("payment_status", ["unpaid", "partial", "paid", "refunded"]);
export const itemStatus = pgEnum("item_status", ["pending", "accepted", "void"]);
/** "app": paid to the delivery app (Talabat, Careem), which pays the café later; never in a drawer. */
export const paymentMethod = pgEnum("payment_method", ["cash", "card", "cliq", "online", "app"]);
/** A guest paying from the menu: started, then paid, failed or dropped. */
export const onlinePayStatus = pgEnum("online_pay_status", ["pending", "paid", "failed", "cancelled"]);
export const callKind = pgEnum("call_kind", ["waiter", "bill"]);
export const callStatus = pgEnum("call_status", ["open", "done"]);

export type StaffRole = (typeof staffRole.enumValues)[number];
export type OrderSource = (typeof orderSource.enumValues)[number];
export type OrderType = (typeof orderType.enumValues)[number];
export type DeliveryApp = (typeof deliveryApp.enumValues)[number];
export type OrderStatus = (typeof orderStatus.enumValues)[number];
export type PaymentStatus = (typeof paymentStatus.enumValues)[number];
export type ItemStatus = (typeof itemStatus.enumValues)[number];
export type PaymentMethod = (typeof paymentMethod.enumValues)[number];
export type CallKind = (typeof callKind.enumValues)[number];
export type CallStatus = (typeof callStatus.enumValues)[number];
