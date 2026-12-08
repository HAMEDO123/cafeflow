/**
 * POS server flows (src/server/pos-*.ts) against the seeded cafeflow_test database:
 * checkout with discounts + manager approval, refunds with approval, held tickets, cashier report.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, getPool } from "@/db";
import { branches, posApprovals, posHeldTickets, products, staff } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { AppError } from "@/server/errors";
import { pay } from "@/server/orders";
import { issueApproval, requireApproval } from "@/server/pos-approval";
import { discardHeld, holdTicket, listHeld, recallHeld } from "@/server/pos-held";
import { applyDiscounts, checkout, refundWithApproval } from "@/server/pos-orders";
import { cashierReport } from "@/server/pos-reports";
import { closeShift, getOpenShift, openShift } from "@/server/shifts";

let cashier: Actor;
let manager: Actor;
let midtown: number;
let turkish: { id: number; price: number };
let bottle: { id: number; price: number };
let openedShiftId: number | null = null;

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof AppError) return err.code;
    throw err;
  }
  throw new Error("expected an AppError");
}

beforeAll(async () => {
  const [b] = await db.select().from(branches).where(eq(branches.slug, "midtown"));
  midtown = b.id;
  const people = await db.select().from(staff);
  const c = people.find((p) => p.role === "cashier")!;
  const m = people.find((p) => p.role === "manager")!;
  cashier = { staffId: c.id, role: "cashier", branchId: midtown };
  manager = { staffId: m.id, role: "manager", branchId: midtown };
  const [t] = await db.select().from(products).where(eq(products.nameEn, "Turkish Coffee"));
  const [bt] = await db.select().from(products).where(eq(products.nameEn, "Cold Brew Bottle"));
  turkish = { id: t.id, price: t.price };
  bottle = { id: bt.id, price: bt.price };
  // Other test files expect the cashier to start without a shift: open one here and close it in afterAll.
  if (!(await getOpenShift(cashier.staffId))) openedShiftId = (await openShift(cashier, { openingCash: 10000 })).id;
});

afterAll(async () => {
  if (openedShiftId) await closeShift(cashier, { shiftId: openedShiftId, countedCash: 0 });
  await getPool().end();
});

describe("manager approval", () => {
  it("issues a token for a manager PIN and rejects a wrong PIN", async () => {
    expect(await code(issueApproval("0000", "discount", midtown, cashier.staffId))).toBe("invalid_pin");
    const ok = await issueApproval("8642", "discount", midtown, cashier.staffId);
    expect(ok.managerName).toBe("مدير");
    const approval = await requireApproval(cashier, "discount", midtown, ok.token);
    expect(approval.managerId).toBe(manager.staffId);
    // wrong action or branch
    expect(await code(requireApproval(cashier, "refund", midtown, ok.token))).toBe("approval_invalid");
    expect(await code(requireApproval(cashier, "discount", midtown + 1, ok.token))).toBe("approval_invalid");
    expect(await code(requireApproval(cashier, "discount", midtown, null))).toBe("approval_required");
    // a signed-in manager approves themselves
    expect((await requireApproval(manager, "discount", midtown, null)).managerId).toBe(manager.staffId);
  });
});

describe("checkout with discounts", () => {
  let orderId: string;

  it("refuses discounts without approval and writes nothing", async () => {
    const before = (await db.select().from(posApprovals)).length;
    const err = await code(
      checkout(cashier, {
        type: "takeaway",
        items: [{ productId: turkish.id, qty: 2 }],
        discounts: { lines: [{ newIndex: 0, kind: "percent", value: 10 }], order: null },
      }),
    );
    expect(err).toBe("approval_required");
    expect((await db.select().from(posApprovals)).length).toBe(before);
  });

  it("creates the order with line + order discounts computed on the server", async () => {
    const { token } = await issueApproval("8642", "discount", midtown, cashier.staffId);
    const detail = await checkout(cashier, {
      type: "takeaway",
      items: [
        { productId: turkish.id, qty: 2, expectedUnitPrice: turkish.price },
        { productId: bottle.id, qty: 1 },
      ],
      discounts: { lines: [{ newIndex: 0, kind: "percent", value: 10 }], order: { kind: "amount", value: 500 } },
      approval: token,
    });
    orderId = detail.id;
    const sub = turkish.price * 2 + bottle.price;
    const line = Math.round(turkish.price * 2 * 0.1);
    expect(detail).toMatchObject({ source: "pos", status: "accepted", subtotal: sub, discount: line + 500, total: sub - line - 500 });
    expect(detail.discountBreakdown?.lines).toHaveLength(1);
    expect(detail.discountBreakdown?.lines[0]).toMatchObject({ kind: "percent", value: 10, amount: line });
    expect(detail.discountBreakdown?.orderDiscount).toMatchObject({ amount: 500 });
    expect(detail.discountBreakdown?.approvedBy).toBe(manager.staffId);
  });

  it("adds items later without re-approval when the rules did not change", async () => {
    const first = await checkout(cashier, { orderId, type: "takeaway", items: [] });
    const rules = first.discountBreakdown!;
    const detail = await checkout(cashier, {
      orderId,
      type: "takeaway",
      items: [{ productId: bottle.id, qty: 1 }],
      discounts: { lines: rules.lines.map((l) => ({ itemId: l.itemId, kind: l.kind, value: l.value })), order: { kind: "amount", value: 500 } },
    });
    expect(detail.items.filter((i) => i.status !== "void")).toHaveLength(3);
    expect(detail.subtotal).toBe(turkish.price * 2 + bottle.price * 2);
  });

  it("removing discounts needs no approval", async () => {
    const detail = await applyDiscounts(cashier, orderId, { lines: [], order: null });
    expect(detail.discount).toBe(0);
    expect(detail.discountBreakdown).toBeNull();
  });

  it("refunds an item only with manager approval", async () => {
    await pay(cashier, orderId, { method: "cash", tendered: 50000, close: true });
    const detail = await checkout(cashier, { orderId, type: "takeaway", items: [] });
    const item = detail.items.find((i) => i.productId === bottle.id)!;
    expect(await code(refundWithApproval(cashier, orderId, { itemIds: [item.id] }, null))).toBe("approval_required");
    const { token } = await issueApproval("8642", "refund", midtown, cashier.staffId);
    const res = await refundWithApproval(cashier, orderId, { itemIds: [item.id], reason: "test" }, token);
    expect(res.refunds.reduce((s, r) => s + r.amount, 0)).toBe(bottle.price);
    expect(res.detail.paymentStatus).toBe("paid");
    expect(res.detail.items.find((i) => i.id === item.id)?.status).toBe("void");
    const log = await db.select().from(posApprovals).where(eq(posApprovals.orderId, orderId));
    expect(log.map((l) => l.action).sort()).toEqual(["discount", "refund"]);
  });
});

describe("held tickets", () => {
  it("holds, lists, recalls (removing it) and discards", async () => {
    const held = await holdTicket(cashier, { label: "أبو أحمد", payload: { lines: [{ key: "n:1" }], type: "takeaway" }, total: 2500, itemsCount: 1 });
    const second = await holdTicket(cashier, { label: "", payload: {}, total: 0, itemsCount: 0 });
    const list = await listHeld(cashier);
    expect(list.map((r) => r.id)).toEqual(expect.arrayContaining([held.id, second.id]));
    expect(list.find((r) => r.id === held.id)).toMatchObject({ label: "أبو أحمد", staffName: "كاشير 1", total: 2500 });
    const back = await recallHeld(cashier, held.id);
    expect(back.payload).toEqual({ lines: [{ key: "n:1" }], type: "takeaway" });
    expect(await code(recallHeld(cashier, held.id))).toBe("held_not_found");
    await discardHeld(cashier, second.id);
    expect(await db.select().from(posHeldTickets).where(eq(posHeldTickets.id, second.id))).toHaveLength(0);
    // another branch can't see or recall it
    const other = await holdTicket(cashier, { label: "x", payload: {}, total: 0, itemsCount: 0 });
    expect(await code(recallHeld({ ...cashier, branchId: midtown + 1 }, other.id))).toBe("held_not_found");
    await discardHeld(cashier, other.id);
  });
});

describe("cashier report", () => {
  it("returns today's branch sales and the open shift (X report)", async () => {
    const { report, shift } = await cashierReport(cashier);
    expect(report.summary.orders).toBeGreaterThan(0);
    expect(report.byMethod.map((m) => m.method)).toEqual(["cash", "card", "cliq", "online", "app"]);
    expect(shift?.shift.staffId).toBe(cashier.staffId);
    expect(shift!.expectedCash).toBe(shift!.shift.openingCash + shift!.byMethod.cash - shift!.refundsByMethod.cash);
  });
});
