import type { Role } from "@/lib/portals";
/**
 * Client-side shapes for the POS. Server types are imported as types only (JSON over the wire
 * turns Date into string, so the wire types are declared here).
 */
import type { DeliveryApp, ItemStatus, OptionSnapshot, OrderSource, OrderStatus, OrderType, PaymentMethod, PaymentStatus, SizeSnapshot } from "@/db/schema";
import type { MenuCategory, MenuOptionGroup, MenuProduct } from "@/server/menu";
import type { DiscountRule } from "@/server/pos-math";

export type { DeliveryApp, DiscountRule, MenuCategory, MenuOptionGroup, MenuProduct, OrderStatus, OrderType, PaymentMethod, PaymentStatus };

export type PosSession = { staffId: number; name: string; role: Role; branchId: number };
export type PosBranch = { id: number; slug: string; nameAr: string; nameEn: string; /** Drive-thru, when the branch has one. */ drive?: { open: boolean; token: string | null; /** Who has the drive-thru window open now. */ till: { staffId: number; name: string } | null } | null };
export type ReceiptSettings = {
  taxRate: number;
  header: { ar: string; en: string };
  footer: { ar: string; en: string };
  whatsapp: string;
  /** Delivery apps switched on in Settings (Talabat, Careem): the till offers them as order types. */
  deliveryApps?: DeliveryApp[];
};

export type WireItem = {
  id: number;
  orderId: string;
  productId: number | null;
  nameAr: string;
  nameEn: string;
  size: SizeSnapshot | null;
  options: OptionSnapshot[];
  qty: number;
  unitPrice: number;
  total: number;
  note: string | null;
  status: ItemStatus;
  addedRound: number;
  paid: boolean;
  voidReason: string | null;
  createdAt: string;
};

export type WireOrder = {
  id: string;
  branchId: number;
  number: number;
  businessDate: string;
  source: OrderSource;
  type: OrderType;
  tableId: number | null;
  tableLabel: string | null;
  /** Drive-thru: the number called out, and the car. */
  driveNumber: number | null;
  carInfo: string | null;
  /** A delivery-app order: the app, and its order number. */
  deliveryApp?: DeliveryApp | null;
  externalRef?: string | null;
  /** The name the guest gave (optional). */
  guestName: string | null;
  note: string | null;
  status: OrderStatus;
  subtotal: number;
  discount: number;
  total: number;
  tax: number;
  paidTotal: number;
  refundedTotal: number;
  paymentStatus: PaymentStatus;
  createdBy: number | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  /** A sale rung up while the till was offline: the number its receipt showed ("A-17"). syncedAt is "" until it reached the server. */
  offline?: { number: string; soldAt: string; syncedAt: string; adopted?: boolean; priceChanged?: unknown[] } | null;
  items: WireItem[];
};

export type WirePayment = {
  id: number;
  orderId: string;
  shiftId: number | null;
  staffId: number | null;
  method: PaymentMethod;
  amount: number;
  tendered: number;
  change: number;
  /** A tip the guest added when paying from the phone (not part of the order). */
  tip?: number;
  itemIds: number[] | null;
  createdAt: string;
};

export type WireRefund = {
  id: number;
  orderId: string;
  paymentId: number;
  shiftId: number | null;
  amount: number;
  reason: string | null;
  itemIds: number[] | null;
  staffId: number | null;
  createdAt: string;
};

export type DiscountBreakdownWire = {
  orderId: string;
  lines: (DiscountRule & { itemId: number; amount: number })[];
  orderDiscount: (DiscountRule & { amount: number }) | null;
  approvedBy: number | null;
};

export type PosOrderDetail = WireOrder & {
  payments: WirePayment[];
  refunds: WireRefund[];
  discountBreakdown: DiscountBreakdownWire | null;
  /** Offline discounts/refunds whose manager approval didn't check out on upload. */
  approvalIssues?: { action: string; amount: number; how: string; createdAt: string }[];
};

export type WireShift = {
  id: number;
  branchId: number;
  staffId: number;
  openedAt: string;
  openingCash: number;
  closedAt: string | null;
  countedCash: number | null;
  expectedCash: number | null;
  note: string | null;
  /** counter, or the drive-thru window's own drawer */
  kind: "counter" | "drive";
};

export type ShiftSummary = {
  shift: WireShift;
  byMethod: Record<PaymentMethod, number>;
  refundsByMethod: Record<PaymentMethod, number>;
  paymentsCount: number;
  ordersCount: number;
  expectedCash: number;
  difference: number | null;
};

export type SalesReport = {
  from: string;
  to: string;
  summary: { orders: number; subtotal: number; discount: number; sales: number; tax: number; netOfTax: number; collected: number; refunded: number; averageOrder: number };
  byMethod: { method: PaymentMethod; payments: number; amount: number; refunded: number; tips?: number }[];
  bySource: { source: "qr" | "pos"; orders: number; sales: number }[];
  byCategory: { categoryId: number | null; nameAr: string; nameEn: string; qty: number; sales: number }[];
  topItems: { productId: number | null; nameAr: string; nameEn: string; qty: number; sales: number }[];
  byHour: { hour: number; orders: number; sales: number }[];
};

export type TableStatusWire = {
  id: number;
  /** Guests are still seated (held until a waiter clears it). */
  occupied: boolean;
  branchId: number;
  label: string;
  active: boolean;
  order: { id: string; number: number; status: OrderStatus; source: OrderSource; total: number; paidTotal: number; refundedTotal: number; paymentStatus: PaymentStatus } | null;
  pendingRounds: number[];
};

export type HeldTicketRow = { id: number; label: string; total: number; itemsCount: number; createdAt: string; staffName: string | null };
