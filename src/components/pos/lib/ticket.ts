/**
 * The cashier's ticket: pure state + reducer. New lines live only on the client until checkout;
 * committed lines mirror the server order (key "i:<itemId>") and can only be voided or discounted.
 */
import { computeDiscounts, type DiscountBreakdown } from "@/server/pos-math";
import type { DeliveryApp, DiscountRule, MenuProduct, OrderType, PosOrderDetail } from "./types";
import { offerPercent, withOffer } from "@/lib/offers";

export type TicketLine = {
  key: string;
  /** Set for lines that already exist on the server order. */
  itemId?: number;
  productId: number | null;
  sizeId: number | null;
  optionIds: number[];
  nameAr: string;
  nameEn: string;
  metaAr: string[];
  metaEn: string[];
  unitPrice: number;
  qty: number;
  note: string;
  image: string | null;
  paid?: boolean;
  discount?: DiscountRule | null;
};

export type Ticket = {
  orderId: string | null;
  orderNumber: number | null;
  source: "qr" | "pos" | null;
  type: OrderType;
  tableId: number | null;
  tableLabel: string | null;
  driveNumber: number | null;
  /** type "delivery": the app and the app's order number (typed by the cashier). */
  deliveryApp?: DeliveryApp | null;
  externalRef?: string;
  lines: TicketLine[];
  orderDiscount: DiscountRule | null;
  /** Discount rules changed since the last checkout. */
  discountsDirty: boolean;
  /** Manager approval token for discounts. */
  approval: string | null;
  approvedBy: string | null;
  paidTotal: number;
  refundedTotal: number;
  /** Name given when the ticket was held. */
  label: string | null;
  /** What the guest wrote on the order (QR), read only. */
  note?: string | null;
  /** The name the guest gave, read only. */
  guestName?: string | null;
};

export const emptyTicket = (): Ticket => ({
  orderId: null,
  orderNumber: null,
  source: null,
  type: "takeaway",
  tableId: null,
  tableLabel: null,
  driveNumber: null,
  deliveryApp: null,
  externalRef: "",
  lines: [],
  orderDiscount: null,
  discountsDirty: false,
  approval: null,
  approvedBy: null,
  paidTotal: 0,
  refundedTotal: 0,
  label: null,
});

let seq = 0;
export const newKey = () => `n:${Date.now().toString(36)}:${(seq++).toString(36)}`;

export type NewLineInput = Omit<TicketLine, "key" | "itemId" | "paid">;

export type TicketAction =
  | { type: "add"; line: NewLineInput }
  | { type: "replaceLine"; key: string; line: NewLineInput }
  | { type: "qty"; key: string; qty: number }
  | { type: "note"; key: string; note: string }
  | { type: "remove"; key: string }
  | { type: "lineDiscount"; key: string; discount: DiscountRule | null }
  | { type: "orderDiscount"; discount: DiscountRule | null }
  | { type: "approval"; token: string; name: string }
  | { type: "setType"; orderType: OrderType }
  | { type: "setApp"; app: DeliveryApp }
  | { type: "setRef"; ref: string }
  | { type: "setTable"; tableId: number | null; tableLabel: string | null }
  | { type: "load"; ticket: Ticket }
  | { type: "reprice"; products: Map<number, MenuProduct> }
  | { type: "clear" };

const sameConfig = (a: NewLineInput, b: TicketLine) =>
  !b.itemId &&
  a.productId === b.productId &&
  a.sizeId === b.sizeId &&
  a.optionIds.length === b.optionIds.length &&
  a.optionIds.every((id) => b.optionIds.includes(id)) &&
  a.note.trim() === b.note.trim() &&
  !b.discount;

export function ticketReducer(state: Ticket, action: TicketAction): Ticket {
  switch (action.type) {
    case "add": {
      const idx = state.lines.findIndex((l) => sameConfig(action.line, l));
      if (idx >= 0) {
        const lines = state.lines.slice();
        lines[idx] = { ...lines[idx], qty: Math.min(99, lines[idx].qty + action.line.qty) };
        return { ...state, lines };
      }
      return { ...state, lines: [...state.lines, { ...action.line, key: newKey() }] };
    }
    case "replaceLine":
      return { ...state, lines: state.lines.map((l) => (l.key === action.key && !l.itemId ? { ...action.line, key: l.key, discount: l.discount } : l)) };
    case "qty":
      return { ...state, lines: state.lines.map((l) => (l.key === action.key && !l.itemId ? { ...l, qty: Math.max(1, Math.min(99, action.qty)) } : l)) };
    case "note":
      return { ...state, lines: state.lines.map((l) => (l.key === action.key && !l.itemId ? { ...l, note: action.note.slice(0, 200) } : l)) };
    case "remove":
      return { ...state, lines: state.lines.filter((l) => l.key !== action.key || !!l.itemId) };
    case "lineDiscount":
      return { ...state, discountsDirty: true, lines: state.lines.map((l) => (l.key === action.key ? { ...l, discount: action.discount } : l)) };
    case "orderDiscount":
      return { ...state, discountsDirty: true, orderDiscount: action.discount };
    case "approval":
      return { ...state, approval: action.token, approvedBy: action.name };
    case "setType":
      if (state.orderId) return state;
      return { ...state, type: action.orderType, deliveryApp: null, externalRef: "", ...(action.orderType !== "dine_in" ? { tableId: null, tableLabel: null } : {}) };
    case "setApp":
      if (state.orderId) return state;
      return { ...state, type: "delivery", deliveryApp: action.app, tableId: null, tableLabel: null };
    case "setRef":
      if (state.orderId) return state;
      return { ...state, externalRef: action.ref };
    case "setTable":
      if (state.orderId) return state;
      return { ...state, type: action.tableId ? "dine_in" : state.type, tableId: action.tableId, tableLabel: action.tableLabel };
    case "reprice": {
      let changed = false;
      const lines = state.lines.map((l) => {
        const p = !l.itemId && l.productId !== null ? action.products.get(l.productId) : undefined;
        const price = p ? configPrice(p, l.sizeId, l.optionIds) : l.unitPrice;
        if (price === l.unitPrice) return l;
        changed = true;
        return { ...l, unitPrice: price };
      });
      return changed ? { ...state, lines } : state;
    }
    case "load":
      return action.ticket;
    case "clear":
      return emptyTicket();
  }
}

export const lineTotal = (l: TicketLine) => l.unitPrice * l.qty;
export const newLines = (t: Ticket) => t.lines.filter((l) => !l.itemId);
export const hasDiscountRules = (t: Ticket) => !!t.orderDiscount || t.lines.some((l) => !!l.discount);
export const isTicketEmpty = (t: Ticket) => t.lines.length === 0 && !t.orderId;

export type TicketTotals = DiscountBreakdown<string> & {
  /** total after discounts (tax included) */
  grand: number;
  tax: number;
  netPaid: number;
  amountDue: number;
  count: number;
};

export function ticketTotals(t: Ticket, taxRate: number): TicketTotals {
  const rules = new Map<string, DiscountRule>();
  for (const l of t.lines) if (l.discount) rules.set(l.key, l.discount);
  const d = computeDiscounts(
    t.lines.map((l) => ({ key: l.key, total: lineTotal(l) })),
    rules,
    t.orderDiscount,
  );
  const grand = d.due;
  const netPaid = t.paidTotal - t.refundedTotal;
  return {
    ...d,
    grand,
    tax: Math.round((grand * taxRate) / (100 + taxRate)),
    netPaid,
    amountDue: Math.max(0, grand - netPaid),
    count: t.lines.reduce((s, l) => s + l.qty, 0),
  };
}

/** Builds a ticket from a server order (all lines committed, discount rules restored). */
export function orderToTicket(o: PosOrderDetail): Ticket {
  const ruleByItem = new Map((o.discountBreakdown?.lines ?? []).map((l) => [l.itemId, { kind: l.kind, value: l.value } as DiscountRule]));
  const od = o.discountBreakdown?.orderDiscount;
  return {
    orderId: o.id,
    orderNumber: o.number,
    source: o.source,
    type: o.type,
    tableId: o.tableId,
    tableLabel: o.tableLabel,
    driveNumber: o.driveNumber,
    deliveryApp: o.deliveryApp ?? null,
    externalRef: o.externalRef ?? "",
    note: o.note ?? null,
    guestName: o.guestName ?? null,
    lines: o.items
      .filter((i) => i.status !== "void")
      .map((i) => ({
        key: `i:${i.id}`,
        itemId: i.id,
        productId: i.productId,
        sizeId: i.size?.id ?? null,
        optionIds: i.options.map((op) => op.id),
        nameAr: i.nameAr,
        nameEn: i.nameEn,
        metaAr: [i.size?.nameAr ?? "", ...i.options.filter((op) => op.price > 0).map((op) => op.nameAr)].filter(Boolean),
        metaEn: [i.size?.nameEn ?? "", ...i.options.filter((op) => op.price > 0).map((op) => op.nameEn)].filter(Boolean),
        unitPrice: i.unitPrice,
        qty: i.qty,
        note: i.note ?? "",
        image: null,
        paid: i.paid,
        discount: ruleByItem.get(i.id) ?? null,
      })),
    orderDiscount: od ? { kind: od.kind, value: od.value } : null,
    discountsDirty: false,
    approval: null,
    approvedBy: null,
    paidTotal: o.paidTotal,
    refundedTotal: o.refundedTotal,
    label: null,
  };
}

/** Body for POST /api/pos/checkout, or null when the server order is already up to date. */
export function checkoutBody(t: Ticket) {
  const fresh = newLines(t);
  if (t.orderId && fresh.length === 0 && !t.discountsDirty) return null;
  const sendDiscounts = t.discountsDirty || hasDiscountRules(t);
  const freshIndex = new Map(fresh.map((l, i) => [l.key, i]));
  return {
    orderId: t.orderId ?? undefined,
    type: t.type,
    tableId: t.tableId,
    ...(!t.orderId && t.type === "delivery" ? { deliveryApp: t.deliveryApp ?? null, externalRef: t.externalRef?.trim() || null } : {}),
    items: fresh.map((l) => ({
      productId: l.productId!,
      sizeId: l.sizeId,
      optionIds: l.optionIds,
      qty: l.qty,
      note: l.note.trim() || null,
      expectedUnitPrice: l.unitPrice,
    })),
    discounts: sendDiscounts
      ? {
          lines: t.lines
            .filter((l) => l.discount)
            .map((l) => (l.itemId ? { itemId: l.itemId, ...l.discount! } : { newIndex: freshIndex.get(l.key)!, ...l.discount! })),
          order: t.orderDiscount,
        }
      : undefined,
    approval: t.approval,
  };
}

/** Price of a product configuration (mirrors pricing.ts computeLine). */
export function configPrice(p: MenuProduct, sizeId: number | null, optionIds: number[]): number {
  const size = sizeId ? p.sizes.find((s) => s.id === sizeId) : null;
  let price = size ? size.price : p.price;
  for (const g of p.optionGroups) for (const o of g.options) if (optionIds.includes(o.id)) price += o.price;
  return withOffer(price, offerPercent(p.offers, null));
}

/** Default selection: default (or first) size, default options, and for required groups a free option (or the first). */
export function defaultConfig(p: MenuProduct): { sizeId: number | null; optionIds: number[] } {
  const size = p.sizes.find((s) => s.isDefault) ?? p.sizes[0];
  const optionIds: number[] = [];
  for (const g of p.optionGroups) {
    const defs = g.options.filter((o) => o.isDefault);
    if (defs.length) optionIds.push(...defs.slice(0, Math.max(1, g.max)).map((o) => o.id));
    else if (g.required && g.options[0]) optionIds.push((g.options.find((o) => o.price === 0) ?? g.options[0]).id);
  }
  return { sizeId: size?.id ?? null, optionIds };
}

export function lineFromProduct(p: MenuProduct, sizeId: number | null, optionIds: number[], qty: number, note: string): NewLineInput {
  const size = sizeId ? p.sizes.find((s) => s.id === sizeId) : null;
  const opts = p.optionGroups.flatMap((g) => g.options.filter((o) => optionIds.includes(o.id)));
  // Skip zero-price defaults like "No Flavor" in the meta line to keep cards readable.
  const shown = opts.filter((o) => o.price > 0 || !o.isDefault);
  return {
    productId: p.id,
    sizeId: size?.id ?? null,
    optionIds,
    nameAr: p.nameAr,
    nameEn: p.nameEn,
    metaAr: [size?.nameAr ?? "", ...shown.map((o) => o.nameAr)].filter(Boolean),
    metaEn: [size?.nameEn ?? "", ...shown.map((o) => o.nameEn)].filter(Boolean),
    unitPrice: configPrice(p, size?.id ?? null, optionIds),
    qty,
    note,
    image: p.image,
    discount: null,
  };
}

/** A product needs the quick sheet when there is a size or option choice to make. */
export const needsSheet = (p: MenuProduct) => p.sizes.length > 1 || p.optionGroups.some((g) => g.options.length > 1 || !g.required);
