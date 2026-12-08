import "server-only";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx, type Tx } from "@/db";
import { branches, purchaseOrderLines, purchaseOrders, staff, stockItems, suppliers, type PurchaseOrder } from "@/db/schema";
import { assertBranch, assertRole, type Actor } from "./actor";
import { emitAll } from "./bus";
import { AppError, conflict, invalid, notFound } from "./errors";
import { getSettings } from "./settings";
import { round4 } from "./stock-math";

/**
 * Orders from suppliers. A branch manager (or the bakery) picks what to order from the suggested
 * list, the order goes to the supplier on WhatsApp and waits as "ordered"; receiving the delivery
 * against it closes it and keeps what arrived next to what was ordered. The owner only follows.
 */

const ROLES = ["manager", "kitchen"] as const;

export const purchaseOrderSchema = z.object({
  branchId: z.number().int().positive().optional(),
  supplierId: z.number().int().positive(),
  note: z.string().trim().max(300).nullable().optional(),
  /** qty in purchase units; unitPrice fils per purchase unit (defaults to the item's current cost) */
  lines: z
    .array(z.object({ itemId: z.number().int().positive(), qty: z.number().finite().positive().max(1_000_000), unitPrice: z.number().int().nonnegative().max(100_000_000).optional() }))
    .min(1)
    .max(100),
});

export type PurchaseOrderRow = PurchaseOrder & {
  branchAr: string;
  branchEn: string;
  supplierPhone: string | null;
  orderedByName: string | null;
  receivedByName: string | null;
  lines: { id: number; itemId: number; nameAr: string; nameEn: string; baseUnit: "g" | "ml" | "pcs"; purchaseUnitAr: string; purchaseUnitEn: string; purchaseFactor: number; qty: number; unitPrice: number; qtyReceived: number | null }[];
  /** The message for the supplier, and the number to send it to (wa.me form), when there is one. */
  waText: string;
  waPhone: string | null;
};

const events = (branchId: number, orderId: number, status: PurchaseOrder["status"]) => [{ type: "stock.purchase" as const, branchId, orderId, status }];

function assertCanOrder(actor: Actor) {
  if (actor.role === "owner") throw new AppError("owner_monitor_only", 403, "The owner follows the stock; the branches and the bakery move it");
  assertRole(actor, [...ROLES]);
}

/** Fils per purchase unit at the item's current cost (cost is millifils per base unit). */
export const purchaseUnitFils = (costMf: number, purchaseFactor: number) => Math.round((costMf * (purchaseFactor > 0 ? purchaseFactor : 1)) / 1000);

/** A phone number as wa.me wants it: Jordan's 07… numbers get 962. */
export function waNumber(phone: string | null | undefined): string | null {
  let d = (phone ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0")) d = `962${d.slice(1)}`;
  else if (d.length === 9 && d.startsWith("7")) d = `962${d}`;
  return d.length >= 10 ? d : null;
}

const plainQty = (n: number) => String(Math.round(n * 1000) / 1000);

/** The WhatsApp message to the supplier (Arabic, the language suppliers here read). */
export function supplierMessage(o: { id: number; supplierName: string; note: string | null; brand: string; branchAr: string; lines: { nameAr: string; qty: number; purchaseUnitAr: string }[] }): string {
  return [
    `مرحبا ${o.supplierName}،`,
    `طلبية جديدة من ${o.brand} – ${o.branchAr}:`,
    "",
    ...o.lines.map((l) => `• ${l.nameAr}: ${plainQty(l.qty)} ${l.purchaseUnitAr}`.trim()),
    ...(o.note ? ["", `ملاحظة: ${o.note}`] : []),
    "",
    `رقم الطلب: PO-${o.id}`,
    "شكراً",
  ].join("\n");
}

async function brandName(tx: DbOrTx) {
  const s = await getSettings(tx);
  return s.business.legalName.ar.trim() || "CafeFlow";
}

/** Places an order with a supplier (status "ordered"). */
export async function placePurchaseOrder(actor: Actor, input: z.infer<typeof purchaseOrderSchema>): Promise<PurchaseOrderRow> {
  assertCanOrder(actor);
  const branchId = actor.branchId ?? input.branchId;
  if (!branchId) throw invalid("branch_required", "Choose a site");
  assertBranch(actor, branchId);
  const id = await db.transaction(async (tx) => {
    const [branch] = await tx.select().from(branches).where(eq(branches.id, branchId));
    if (!branch) throw notFound("branch", { branchId });
    const [supplier] = await tx.select().from(suppliers).where(eq(suppliers.id, input.supplierId));
    if (!supplier || !supplier.active) throw notFound("supplier", { supplierId: input.supplierId });
    const qty = new Map<number, { qty: number; unitPrice?: number }>();
    for (const l of input.lines) {
      const prev = qty.get(l.itemId);
      qty.set(l.itemId, { qty: (prev?.qty ?? 0) + l.qty, unitPrice: l.unitPrice ?? prev?.unitPrice });
    }
    const items = await tx.select().from(stockItems).where(inArray(stockItems.id, [...qty.keys()]));
    if (items.length !== qty.size || items.some((i) => !i.active)) throw invalid("invalid_item", "Some items no longer exist");
    const lines = items.map((i) => {
      const want = qty.get(i.id)!;
      return { itemId: i.id, qty: round4(want.qty), unitPrice: want.unitPrice ?? purchaseUnitFils(i.costMf, i.purchaseFactor) };
    });
    const estimateFils = Math.round(lines.reduce((s, l) => s + l.qty * l.unitPrice, 0));
    const [order] = await tx
      .insert(purchaseOrders)
      .values({ branchId, supplierId: supplier.id, supplierName: supplier.name, note: input.note?.trim() || null, estimateFils, orderedBy: actor.staffId })
      .returning({ id: purchaseOrders.id });
    await tx.insert(purchaseOrderLines).values(lines.map((l) => ({ ...l, orderId: order.id })));
    return order.id;
  });
  emitAll(events(branchId, id, "ordered"));
  return (await listPurchaseOrders({ ids: [id] }))[0];
}

async function ownOrder(actor: Actor, orderId: number, tx: DbOrTx = db) {
  const [order] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, orderId));
  if (!order) throw notFound("purchase_order");
  assertBranch(actor, order.branchId);
  return order;
}

/** The order was (re)sent to the supplier on WhatsApp. */
export async function markPurchaseSent(actor: Actor, orderId: number): Promise<PurchaseOrder> {
  assertCanOrder(actor);
  const order = await ownOrder(actor, orderId);
  if (order.status !== "ordered") throw conflict("purchase_order_closed", "This order is already received or cancelled");
  const [next] = await db.update(purchaseOrders).set({ sentAt: new Date() }).where(eq(purchaseOrders.id, orderId)).returning();
  emitAll(events(order.branchId, orderId, "ordered"));
  return next;
}

/** Takes back an order that hasn't been received. */
export async function cancelPurchaseOrder(actor: Actor, orderId: number): Promise<PurchaseOrder> {
  assertCanOrder(actor);
  const order = await ownOrder(actor, orderId);
  if (order.status !== "ordered") throw conflict("purchase_order_closed", "This order is already received or cancelled");
  const [next] = await db
    .update(purchaseOrders)
    .set({ status: "cancelled", cancelledAt: new Date(), cancelledBy: actor.staffId })
    .where(and(eq(purchaseOrders.id, orderId), eq(purchaseOrders.status, "ordered")))
    .returning();
  if (!next) throw conflict("purchase_order_closed", "This order is already received or cancelled");
  emitAll(events(order.branchId, orderId, "cancelled"));
  return next;
}

/**
 * Inside receiveStock: the delivery is this order's. Locks it, checks it is still open and at the
 * site, and returns the supplier the receipt must carry.
 */
export async function lockOrderForReceipt(tx: Tx, actor: Actor, orderId: number, branchId: number): Promise<PurchaseOrder> {
  const [order] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, orderId)).for("update");
  if (!order) throw notFound("purchase_order");
  assertBranch(actor, order.branchId);
  if (order.branchId !== branchId) throw invalid("purchase_order_other_site", "This order is for another site");
  if (order.status !== "ordered") throw conflict("purchase_order_closed", "This order is already received or cancelled");
  return order;
}

/** Closes the order with what arrived (purchase units per item; items not in the delivery arrived as 0). */
export async function closeOrderWithReceipt(tx: Tx, actor: Actor, orderId: number, receiptId: number, arrived: Map<number, number>) {
  const lines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.orderId, orderId));
  for (const l of lines) await tx.update(purchaseOrderLines).set({ qtyReceived: round4(arrived.get(l.itemId) ?? 0) }).where(eq(purchaseOrderLines.id, l.id));
  await tx.update(purchaseOrders).set({ status: "received", receiptId, receivedAt: new Date(), receivedBy: actor.staffId }).where(eq(purchaseOrders.id, orderId));
}

/** Base units on order and not received yet, per item (one site, or every site). */
export async function onOrderFromSuppliers(branchId: number | null, tx: DbOrTx = db): Promise<Map<number, number>> {
  const rows = await tx
    .select({ itemId: purchaseOrderLines.itemId, qty: sql<number>`coalesce(sum(${purchaseOrderLines.qty} * ${stockItems.purchaseFactor}), 0)::float8` })
    .from(purchaseOrderLines)
    .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.orderId))
    .innerJoin(stockItems, eq(stockItems.id, purchaseOrderLines.itemId))
    .where(and(eq(purchaseOrders.status, "ordered"), branchId ? eq(purchaseOrders.branchId, branchId) : undefined))
    .groupBy(purchaseOrderLines.itemId);
  return new Map(rows.map((r) => [r.itemId, Number(r.qty)]));
}

/** Orders with their lines and the WhatsApp message: one site's, or every site's (the owner). */
export async function listPurchaseOrders(filter: { branchId?: number | null; status?: PurchaseOrder["status"] | "all"; limit?: number; ids?: number[] } = {}): Promise<PurchaseOrderRow[]> {
  const receiver = sql<string | null>`(select name from ${staff} r where r.id = ${purchaseOrders.receivedBy})`;
  const rows = await db
    .select({ o: purchaseOrders, branchAr: branches.nameAr, branchEn: branches.nameEn, supplierPhone: suppliers.phone, orderedByName: staff.name, receivedByName: receiver })
    .from(purchaseOrders)
    .innerJoin(branches, eq(branches.id, purchaseOrders.branchId))
    .leftJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
    .leftJoin(staff, eq(staff.id, purchaseOrders.orderedBy))
    .where(
      and(
        filter.branchId ? eq(purchaseOrders.branchId, filter.branchId) : undefined,
        filter.status && filter.status !== "all" ? eq(purchaseOrders.status, filter.status) : undefined,
        filter.ids ? inArray(purchaseOrders.id, filter.ids) : undefined,
      ),
    )
    .orderBy(desc(purchaseOrders.createdAt))
    .limit(filter.limit ?? 60);
  const ids = rows.map((r) => r.o.id);
  const lines = ids.length
    ? await db
        .select({
          id: purchaseOrderLines.id,
          orderId: purchaseOrderLines.orderId,
          itemId: purchaseOrderLines.itemId,
          qty: purchaseOrderLines.qty,
          unitPrice: purchaseOrderLines.unitPrice,
          qtyReceived: purchaseOrderLines.qtyReceived,
          nameAr: stockItems.nameAr,
          nameEn: stockItems.nameEn,
          baseUnit: stockItems.baseUnit,
          purchaseUnitAr: stockItems.purchaseUnitAr,
          purchaseUnitEn: stockItems.purchaseUnitEn,
          purchaseFactor: stockItems.purchaseFactor,
        })
        .from(purchaseOrderLines)
        .innerJoin(stockItems, eq(stockItems.id, purchaseOrderLines.itemId))
        .where(inArray(purchaseOrderLines.orderId, ids))
        .orderBy(purchaseOrderLines.id)
    : [];
  const brand = rows.length ? await brandName(db) : "";
  return rows.map((r) => {
    const own = lines
      .filter((l) => l.orderId === r.o.id)
      .map(({ orderId: _o, ...l }) => (void _o, { ...l, qty: Number(l.qty), qtyReceived: l.qtyReceived === null ? null : Number(l.qtyReceived), purchaseFactor: Number(l.purchaseFactor), baseUnit: l.baseUnit as "g" | "ml" | "pcs" }));
    return {
      ...r.o,
      branchAr: r.branchAr,
      branchEn: r.branchEn,
      supplierPhone: r.supplierPhone,
      orderedByName: r.orderedByName,
      receivedByName: r.receivedByName,
      lines: own,
      waText: supplierMessage({ id: r.o.id, supplierName: r.o.supplierName, note: r.o.note, brand, branchAr: r.branchAr, lines: own }),
      waPhone: waNumber(r.supplierPhone),
    };
  });
}
