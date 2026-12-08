import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { posApprovals, posOrderDiscounts, type DeliveryApp, type DiscountRule, type OrderType, type PosOrderDiscount } from "@/db/schema";
import { assertRole, CASH_ROLES, type Actor } from "./actor";
import { invalid } from "./errors";
import { addItems, createPosOrder, getOrder, refund, setDiscountRules, setStatus, voidItem, type DiscountRules, type LineInput, type OrderDetail, type RefundResult } from "./orders";
import { logApproval, requireApproval, spendApproval, type Approval } from "./pos-approval";
import { isValidRule, sameRules } from "./pos-math";

/**
 * Cashier flows on top of orders.ts: one-call checkout (create or extend an order, then apply
 * line + order discounts), discounts with manager approval, refunds with manager approval.
 */

/** A discount or refund done offline whose manager approval didn't check out on upload. */
export type ApprovalIssue = { action: string; amount: number; how: string; createdAt: Date };

export type PosOrderDetail = OrderDetail & { discountBreakdown: PosOrderDiscount | null; approvalIssues: ApprovalIssue[] };

export type LineDiscountInput = DiscountRule & { itemId?: number; newIndex?: number };
export type DiscountsInput = { lines: LineDiscountInput[]; order: DiscountRule | null };

export type CheckoutInput = {
  orderId?: string;
  type: OrderType;
  tableId?: number | null;
  deliveryApp?: DeliveryApp | null;
  externalRef?: string | null;
  items: LineInput[];
  note?: string | null;
  /** Omit to leave the order's discounts as they are. */
  discounts?: DiscountsInput;
  approval?: string | null;
  branchId?: number;
  /** Id for a new order (the till's request id): sent again, the same order comes back. */
  clientId?: string;
};

export async function getPosOrder(orderId: string, actor?: Actor): Promise<PosOrderDetail> {
  const order = await getOrder(orderId, actor);
  const [breakdown] = await db.select().from(posOrderDiscounts).where(eq(posOrderDiscounts.orderId, orderId));
  const issues = await db
    .select({ action: posApprovals.action, amount: posApprovals.amount, how: sql<string>`coalesce(${posApprovals.details}->>'how', '')`, createdAt: posApprovals.createdAt })
    .from(posApprovals)
    .where(and(eq(posApprovals.orderId, orderId), sql`${posApprovals.details}->>'approved' = 'false'`));
  return { ...order, discountBreakdown: breakdown ?? null, approvalIssues: issues };
}

function checkRules(input: DiscountsInput) {
  for (const l of input.lines) {
    if (!isValidRule(l)) throw invalid("invalid_discount", "Invalid line discount");
    if (l.itemId == null && l.newIndex == null) throw invalid("invalid_discount", "Line discount needs itemId or newIndex");
  }
  if (input.order && !isValidRule(input.order)) throw invalid("invalid_discount", "Invalid order discount");
}

const isEmpty = (d: DiscountsInput) => d.lines.length === 0 && !d.order;

async function storedRules(orderId: string) {
  const [row] = await db.select().from(posOrderDiscounts).where(eq(posOrderDiscounts.orderId, orderId));
  return {
    lines: (row?.lines ?? []).map((l) => ({ itemId: l.itemId, kind: l.kind, value: l.value })),
    order: row?.orderDiscount ? { kind: row.orderDiscount.kind, value: row.orderDiscount.value } : null,
  };
}

/** Writes the discount rules onto an order. Approval must already be resolved when needed. */
async function writeDiscounts(actor: Actor, orderId: string, input: DiscountRules, approval: Approval | null) {
  const order = await setDiscountRules(actor, orderId, input, approval?.managerId ?? null);
  if (approval) await logApproval({ approval, actor, orderId, amount: order.discount, details: { lines: input.lines, order: input.order } });
}

/** Sets an existing order's discounts. Needs manager approval unless the rules are unchanged or removed. */
export async function applyDiscounts(actor: Actor, orderId: string, input: { lines: (DiscountRule & { itemId: number })[]; order: DiscountRule | null }, approvalToken?: string | null): Promise<PosOrderDetail> {
  assertRole(actor, CASH_ROLES);
  checkRules(input);
  const order = await getOrder(orderId, actor);
  let approval: Approval | null = null;
  if (!isEmpty(input) && !sameRules(input, await storedRules(orderId))) {
    approval = await requireApproval(actor, "discount", order.branchId, approvalToken);
    spendApproval(approval);
  }
  await writeDiscounts(actor, orderId, input, approval);
  return getPosOrder(orderId, actor);
}

/**
 * Creates a POS order (no orderId) or adds a round to an open order, then applies discounts.
 * Line discounts on new lines reference them by `newIndex` (their index in `items`).
 * Approval is checked before anything is written.
 */
export async function checkout(actor: Actor, input: CheckoutInput): Promise<PosOrderDetail> {
  assertRole(actor, CASH_ROLES);
  if (!input.orderId && input.items.length === 0) throw invalid("empty_order", "Nothing to sell");
  const discounts = input.discounts;
  let approval: Approval | null = null;
  if (discounts) {
    checkRules(discounts);
    for (const l of discounts.lines) {
      if (l.newIndex != null && (l.newIndex < 0 || l.newIndex >= input.items.length)) throw invalid("invalid_discount", "Bad newIndex");
    }
    const branchId = actor.branchId ?? input.branchId;
    if (!isEmpty(discounts) && branchId) {
      const unchanged =
        input.orderId &&
        // a percentage would also cut the new items: that needs a fresh approval
        (input.items.length === 0 || discounts.order?.kind !== "percent") &&
        discounts.lines.every((l) => l.itemId != null) &&
        sameRules({ lines: discounts.lines.map((l) => ({ itemId: l.itemId!, kind: l.kind, value: l.value })), order: discounts.order }, await storedRules(input.orderId));
      if (!unchanged) {
        approval = await requireApproval(actor, "discount", branchId, input.approval);
        spendApproval(approval);
      }
    }
  }

  // Items added without naming the discounts would still fall under an approved percentage.
  if (!discounts && input.orderId && input.items.length > 0 && actor.role === "cashier" && (await storedRules(input.orderId)).order?.kind === "percent") {
    throw invalid("discounts_required", "Send the order's discounts with the new items");
  }

  let orderId = input.orderId;
  let round: number | null = null;
  if (!orderId) {
    const created = await createPosOrder(actor, {
      id: input.clientId,
      type: input.type,
      tableId: input.tableId ?? null,
      deliveryApp: input.deliveryApp ?? null,
      externalRef: input.externalRef ?? null,
      items: input.items,
      note: input.note,
      branchId: input.branchId,
    });
    orderId = created.id;
    round = 1;
  } else if (input.items.length > 0) {
    await addItems(actor, orderId, input.items);
    const after = await getOrder(orderId, actor);
    round = Math.max(...after.items.map((i) => i.addedRound));
  }

  if (discounts) {
    let newIds: number[] = [];
    if (round !== null) {
      const after = await getOrder(orderId, actor);
      newIds = after.items.filter((i) => i.addedRound === round).sort((a, b) => a.id - b.id).map((i) => i.id);
    }
    const lines = discounts.lines.map((l) => ({ itemId: l.itemId ?? newIds[l.newIndex!], kind: l.kind, value: l.value })).filter((l) => l.itemId != null);
    try {
      await writeDiscounts(actor, orderId, { lines, order: discounts.order }, approval);
    } catch (err) {
      // All or nothing: without its discount the sale didn't happen, so trying again can't add the items twice.
      if (!input.orderId) await setStatus(actor, orderId, "cancelled");
      else for (const id of newIds) await voidItem(actor, orderId, id, "checkout_failed", { internal: true });
      throw err;
    }
  }
  return getPosOrder(orderId, actor);
}

/** Refund by items or amount, approved by a manager (or done by one). */
export async function refundWithApproval(
  actor: Actor,
  orderId: string,
  input: { itemIds?: number[]; amount?: number; paymentId?: number; reason?: string | null },
  approvalToken?: string | null,
): Promise<RefundResult & { detail: PosOrderDetail }> {
  assertRole(actor, CASH_ROLES);
  const order = await getOrder(orderId, actor);
  const approval = await requireApproval(actor, "refund", order.branchId, approvalToken);
  spendApproval(approval);
  const result = await refund(actor, orderId, input);
  const amount = result.refunds.reduce((s, r) => s + r.amount, 0);
  await logApproval({ approval, actor, orderId, amount, details: { itemIds: input.itemIds ?? null, reason: input.reason ?? null } });
  return { ...result, detail: await getPosOrder(orderId, actor) };
}
