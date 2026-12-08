import "server-only";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { db, type Tx } from "@/db";
import {
  branches,
  countRequests,
  prepRecipeLines,
  prepRecipes,
  productionRuns,
  stockBatches,
  stockCountLines,
  stockCounts,
  stockItems,
  stockItemSites,
  stockReceiptLines,
  stockReceipts,
  stockTransferLines,
  stockTransfers,
  storageLocations,
  tempAlerts,
  tempLogs,
  type StaffRole,
  type WasteReason,
} from "@/db/schema";
import { assertBranch, assertRole, type Actor } from "./actor";
import { emit, emitAll, type BusEvent } from "./bus";
import { AppError, conflict, invalid, notFound } from "./errors";
import { addStock, afterStockChange, consume, defaultLocationFor, onHandAt, type StockTouch } from "./stock";
import { markOrdersSent, reopenOrdersOf } from "./stock-orders";
import { closeOrderWithReceipt, lockOrderForReceipt } from "./purchase-orders";
import { costFils, movingAverageMf, prepUnitCostMf, purchasePriceToMf, round4, tempInRange } from "./stock-math";
import { addDays, ammanDate } from "./time";

/**
 * Inventory operations. Every function checks the actor's role and site, runs in one
 * transaction, emits its events after commit and then re-checks product availability.
 *
 * Roles: owner/manager/kitchen manage stock (receive, transfer, production, approve counts);
 * every /stock role (incl. waiter and cashier) may log temperatures, record waste and submit counts.
 */

/** Manage stock: receive, transfers, production, approvals, settings. */
export const INVENTORY_ROLES: StaffRole[] = ["owner", "manager", "kitchen"];
/** Everyone on the /stock app. */
export const STOCK_STAFF_ROLES: StaffRole[] = ["owner", "manager", "kitchen", "stock"];
/** Fridge readings: the branch's people, baristas included. The owner follows them on the dashboard. */
export const TEMP_ROLES: StaffRole[] = ["manager", "kitchen", "stock", "barista"];
/** Approve/reject counts, resolve temperature alerts. */
export const APPROVER_ROLES: StaffRole[] = ["owner", "manager"];
/** Approving or rejecting a count is the branch manager's job; the owner only follows the results. */
export const COUNT_APPROVER_ROLES: StaffRole[] = ["manager"];

type Done<T> = { result: T; events: BusEvent[]; touches: StockTouch[] };

/** The owner follows the stock (every branch and the bakery) but doesn't move it: no sending, producing, receiving or wasting. */
function assertNotOwner(actor: Actor) {
  if (actor.role === "owner") throw new AppError("owner_monitor_only", 403, "The owner follows the stock; the branches and the bakery move it");
}

async function run<T>(fn: (tx: Tx) => Promise<Done<T>>): Promise<T> {
  const { result, events, touches } = await db.transaction(fn);
  emitAll(events);
  for (const t of touches) await afterStockChange(t);
  return result;
}

async function siteOf(tx: Tx, branchId: number) {
  const [b] = await tx.select().from(branches).where(eq(branches.id, branchId));
  if (!b) throw notFound("branch", { branchId });
  return b;
}

async function locationAt(tx: Tx, locationId: number, branchId: number) {
  const [loc] = await tx.select().from(storageLocations).where(eq(storageLocations.id, locationId));
  if (!loc || loc.branchId !== branchId || !loc.active) throw invalid("invalid_location", "Location is not at this site", { locationId });
  return loc;
}

async function loadItem(tx: Tx, itemId: number) {
  const [item] = await tx.select().from(stockItems).where(eq(stockItems.id, itemId));
  if (!item) throw notFound("stock_item", { itemId });
  return item;
}

const positive = (q: number, field = "qty") => {
  if (!Number.isFinite(q) || q <= 0) throw invalid("invalid_qty", `${field} must be more than 0`);
  return round4(q);
};

const defaultExpiry = (shelfLifeDays: number | null) => (shelfLifeDays ? addDays(ammanDate(), shelfLifeDays) : null);

// --- receive ------------------------------------------------------------------------------------

export type ReceiveLine = { itemId: number; locationId?: number | null; qty: number; unitPrice: number; expiresOn?: string | null };
export type ReceiveInput = { branchId: number; supplierId?: number | null; invoiceNo?: string | null; note?: string | null; lines: ReceiveLine[]; /** the supplier order this delivery fills (closes it) */ purchaseOrderId?: number | null };

/**
 * A supplier delivery: qty in purchase units at a price per purchase unit (fils). Updates the
 * moving-average cost and adds a batch per line (deficits are filled first).
 */
export async function receiveStock(actor: Actor, input: ReceiveInput) {
  assertNotOwner(actor);
  assertRole(actor, INVENTORY_ROLES);
  assertBranch(actor, input.branchId);
  if (!input.lines.length) throw invalid("empty_receipt", "Add at least one item");
  return run(async (tx) => {
    await siteOf(tx, input.branchId);
    // A delivery against an order carries the order's supplier and closes it.
    const order = input.purchaseOrderId ? await lockOrderForReceipt(tx, actor, input.purchaseOrderId, input.branchId) : null;
    const supplierId = order ? order.supplierId : (input.supplierId ?? null);
    let total = 0;
    const prepared = [];
    for (const l of input.lines) {
      const item = await loadItem(tx, l.itemId);
      if (l.locationId) await locationAt(tx, l.locationId, input.branchId);
      const qtyPurchase = positive(l.qty);
      if (!Number.isInteger(l.unitPrice) || l.unitPrice < 0) throw invalid("invalid_amount", "Price must be whole fils");
      const qtyBase = round4(qtyPurchase * item.purchaseFactor);
      const costMf = purchasePriceToMf(l.unitPrice, item.purchaseFactor);
      total += Math.round(qtyPurchase * l.unitPrice);
      prepared.push({ l, item, qtyPurchase, qtyBase, costMf });
    }
    const [receipt] = await tx
      .insert(stockReceipts)
      .values({ branchId: input.branchId, supplierId, invoiceNo: input.invoiceNo?.trim() || null, note: input.note?.trim() || null, total, staffId: actor.staffId })
      .returning();
    for (const p of [...prepared].sort((a, b) => a.item.id - b.item.id)) {
      // Moving average over everything on hand (all sites), from the cost as it is now: the same item
      // may be on two lines, or on another delivery being saved at the same time.
      const [current] = await tx.select({ costMf: stockItems.costMf }).from(stockItems).where(eq(stockItems.id, p.item.id)).for("update");
      const [{ qty: onHand }] = await tx.select({ qty: sql<number>`coalesce(sum(${stockBatches.qty}), 0)::float8` }).from(stockBatches).where(eq(stockBatches.itemId, p.item.id));
      const newCost = movingAverageMf(Number(onHand), current.costMf, p.qtyBase, p.costMf);
      await tx.update(stockItems).set({ costMf: newCost }).where(eq(stockItems.id, p.item.id));
      const expiresOn = p.l.expiresOn ?? defaultExpiry(p.item.shelfLifeDays);
      const { batchId } = await addStock(tx, {
        itemId: p.item.id,
        branchId: input.branchId,
        qty: p.qtyBase,
        locationId: p.l.locationId ?? null,
        costMf: p.costMf,
        expiresOn,
        source: "receipt",
        sourceRef: String(receipt.id),
        type: "receive",
        refType: "receipt",
        refId: receipt.id,
        staffId: actor.staffId,
      });
      await tx.insert(stockReceiptLines).values({
        receiptId: receipt.id,
        itemId: p.item.id,
        locationId: p.l.locationId ?? null,
        qtyPurchase: p.qtyPurchase,
        qtyBase: p.qtyBase,
        unitPrice: p.l.unitPrice,
        costMf: p.costMf,
        expiresOn,
        batchId,
      });
    }
    const itemIds = prepared.map((p) => p.item.id);
    if (order) {
      const arrived = new Map<number, number>();
      for (const p of prepared) arrived.set(p.item.id, (arrived.get(p.item.id) ?? 0) + p.qtyPurchase);
      await closeOrderWithReceipt(tx, actor, order.id, receipt.id, arrived);
    }
    return {
      result: receipt,
      events: [
        { type: "stock.changed", branchId: input.branchId, itemIds, reason: "receive" },
        ...(order ? [{ type: "stock.purchase" as const, branchId: input.branchId, orderId: order.id, status: "received" as const }] : []),
      ],
      touches: [{ branchId: input.branchId, itemIds }],
    };
  });
}

// --- transfers ----------------------------------------------------------------------------------

/** `locationId` (optional) is the source location: its batches go first (FIFO), the rest comes from the site's other locations. */
export type TransferInput = { fromBranchId: number; toBranchId: number; note?: string | null; lines: { itemId: number; qty: number; locationId?: number | null }[]; orderIds?: number[]; driver?: { name: string; plate: string; phone: string } };

const transferEvents = (t: { id: number; fromBranchId: number; toBranchId: number; status: "sent" | "received" | "cancelled" }): BusEvent[] =>
  [t.toBranchId, t.fromBranchId].map((branchId) => ({ type: "stock.transfer", branchId, transferId: t.id, fromBranchId: t.fromBranchId, toBranchId: t.toBranchId, status: t.status }));

/** Sends stock to another site (branch <-> branch, or bakery -> branch dispatch). Stock is in transit until received. */
export async function createTransfer(actor: Actor, input: TransferInput) {
  assertRole(actor, INVENTORY_ROLES);
  assertNotOwner(actor);
  assertBranch(actor, input.fromBranchId);
  if (input.fromBranchId === input.toBranchId) throw invalid("same_site", "Pick another site");
  const lines = input.lines.filter((l) => l.qty > 0);
  if (!lines.length) throw invalid("empty_transfer", "Add at least one item");
  return run(async (tx) => {
    await siteOf(tx, input.fromBranchId);
    await siteOf(tx, input.toBranchId);
    const [transfer] = await tx
      .insert(stockTransfers)
      .values({ fromBranchId: input.fromBranchId, toBranchId: input.toBranchId, note: input.note?.trim() || null, sentBy: actor.staffId, status: "sent", driverName: input.driver?.name.trim() || null, driverPlate: input.driver?.plate.trim() || null, driverPhone: input.driver?.phone.trim() || null })
      .returning();
    for (const l of lines) {
      const item = await loadItem(tx, l.itemId);
      const qty = positive(l.qty);
      const [{ onHand }] = await tx
        .select({ onHand: sql<number>`coalesce(sum(${stockBatches.qty}), 0)::float8` })
        .from(stockBatches)
        .where(and(eq(stockBatches.itemId, item.id), eq(stockBatches.branchId, input.fromBranchId)));
      if (qty > Math.max(0, Number(onHand)) + 1e-6) throw invalid("more_than_you_have", "More than this site has", { itemId: item.id, have: Math.max(0, round4(Number(onHand))) });
      const move = { itemId: item.id, branchId: input.fromBranchId, type: "transfer_out" as const, refType: "transfer", refId: transfer.id, staffId: actor.staffId, unitCostMf: item.costMf };
      const taken: Awaited<ReturnType<typeof consume>>["taken"] = [];
      let rest = qty;
      if (l.locationId) {
        await locationAt(tx, l.locationId, input.fromBranchId);
        const [{ there }] = await tx
          .select({ there: sql<number>`coalesce(sum(${stockBatches.qty}) filter (where ${stockBatches.qty} > 0), 0)::float8` })
          .from(stockBatches)
          .where(and(eq(stockBatches.itemId, item.id), eq(stockBatches.branchId, input.fromBranchId), eq(stockBatches.locationId, l.locationId)));
        const fromLoc = round4(Math.min(rest, Number(there)));
        if (fromLoc > 0) {
          taken.push(...(await consume(tx, { ...move, qty: fromLoc, locationId: l.locationId })).taken);
          rest = round4(rest - fromLoc);
        }
      }
      if (rest > 0) taken.push(...(await consume(tx, { ...move, qty: rest })).taken);
      const out = { taken };
      const expiries = out.taken.map((t) => t.expiresOn).filter((d): d is string => !!d).sort();
      await tx.insert(stockTransferLines).values({ transferId: transfer.id, itemId: item.id, qtySent: qty, unitCostMf: item.costMf, expiresOn: expiries[0] ?? defaultExpiry(item.shelfLifeDays) });
    }
    const itemIds = lines.map((l) => l.itemId);
    // The bakery sending to a branch fulfils that branch's open orders.
    const sentOrders = await markOrdersSent(tx, { kitchenId: input.fromBranchId, toBranchId: input.toBranchId, transferId: transfer.id, staffId: actor.staffId, orderIds: input.orderIds, itemIds });
    const orderEvents: BusEvent[] = sentOrders.flatMap((orderId) => [input.toBranchId, input.fromBranchId].map((branchId) => ({ type: "stock.order" as const, branchId, orderBranchId: input.toBranchId, orderId, status: "sent" as const })));
    return {
      result: transfer,
      events: [...transferEvents(transfer), ...orderEvents, { type: "stock.changed", branchId: input.fromBranchId, itemIds, reason: "transfer_out" }],
      touches: [{ branchId: input.fromBranchId, itemIds }],
    };
  });
}

export type ReceiveTransferInput = { lines?: { lineId: number; qtyReceived: number; locationId?: number | null }[]; note?: string | null; /** every line must be counted (blind portals) */ complete?: boolean };

/**
 * The receiving site confirms a transfer. Lines not listed arrive in full; a lower qtyReceived
 * records a shortage (qtySent - qtyReceived) on the line.
 */
export async function receiveTransfer(actor: Actor, transferId: number, input: ReceiveTransferInput = {}) {
  assertNotOwner(actor);
  // Any staff member at the receiving site confirms arrival (on /stock they count it blind).
  assertRole(actor, STOCK_STAFF_ROLES);
  return run(async (tx) => {
    const [transfer] = await tx.select().from(stockTransfers).where(eq(stockTransfers.id, transferId)).for("update");
    if (!transfer) throw notFound("transfer", { transferId });
    assertBranch(actor, transfer.toBranchId);
    if (transfer.status !== "sent") throw conflict("transfer_not_pending", "This transfer was already handled");
    const lines = await tx.select().from(stockTransferLines).where(eq(stockTransferLines.transferId, transferId));
    if (input.complete && lines.some((l) => !input.lines?.some((g) => g.lineId === l.id))) throw invalid("count_every_line", "Count every line");
    for (const line of lines) {
      const given = input.lines?.find((l) => l.lineId === line.id);
      const qtyReceived = given ? round4(Math.max(0, given.qtyReceived)) : line.qtySent;
      if (given?.locationId) await locationAt(tx, given.locationId, transfer.toBranchId);
      const locationId = given?.locationId ?? (await defaultLocationFor(tx, line.itemId, transfer.toBranchId));
      if (qtyReceived > 0) {
        await addStock(tx, {
          itemId: line.itemId,
          branchId: transfer.toBranchId,
          qty: qtyReceived,
          locationId,
          costMf: line.unitCostMf,
          expiresOn: line.expiresOn,
          source: "transfer",
          sourceRef: String(transfer.id),
          type: "transfer_in",
          refType: "transfer",
          refId: transfer.id,
          staffId: actor.staffId,
          note: qtyReceived < line.qtySent ? `shortage ${round4(line.qtySent - qtyReceived)}` : qtyReceived > line.qtySent ? `over ${round4(qtyReceived - line.qtySent)}` : null,
        });
      }
      await tx.update(stockTransferLines).set({ qtyReceived, toLocationId: locationId }).where(eq(stockTransferLines.id, line.id));
    }
    // The branch manager (or the bakery's own staff) receiving it has checked it; anyone else's count waits for the manager.
    const checked = actor.role === "manager" || actor.role === "kitchen";
    const [done] = await tx
      .update(stockTransfers)
      .set({ status: "received", receivedBy: actor.staffId, receivedAt: new Date(), receiveNote: input.note?.trim() || null, ...(checked ? { confirmedAt: new Date(), confirmedBy: actor.staffId } : {}) })
      .where(eq(stockTransfers.id, transferId))
      .returning();
    const itemIds = lines.map((l) => l.itemId);
    return {
      result: done,
      events: [...transferEvents(done), { type: "stock.changed", branchId: done.toBranchId, itemIds, reason: "transfer_in" }],
      touches: [{ branchId: done.toBranchId, itemIds }],
    };
  });
}

export type ConfirmReceiptInput = { lines?: { lineId: number; qtyReceived: number }[]; note?: string | null };

/**
 * The branch manager checks a shipment their staff counted in: sent next to counted. A line they
 * correct moves the stock by the difference (the goods were already added at the count).
 */
export async function confirmTransferReceipt(actor: Actor, transferId: number, input: ConfirmReceiptInput = {}) {
  assertRole(actor, COUNT_APPROVER_ROLES);
  return run(async (tx) => {
    const [transfer] = await tx.select().from(stockTransfers).where(eq(stockTransfers.id, transferId)).for("update");
    if (!transfer) throw notFound("transfer", { transferId });
    assertBranch(actor, transfer.toBranchId);
    if (transfer.status !== "received") throw conflict("transfer_not_received", "This shipment hasn't been counted in yet");
    if (transfer.confirmedAt) throw conflict("receipt_already_confirmed", "This receipt was already confirmed");
    const lines = await tx.select().from(stockTransferLines).where(eq(stockTransferLines.transferId, transferId));
    const changed: number[] = [];
    for (const line of lines) {
      const given = input.lines?.find((l) => l.lineId === line.id);
      if (!given) continue;
      const was = Number(line.qtyReceived ?? 0);
      const now = round4(Math.max(0, given.qtyReceived));
      const diff = round4(now - was);
      if (Math.abs(diff) < 1e-6) continue;
      const ref = { type: "count_adjust" as const, refType: "transfer", refId: transfer.id, staffId: actor.staffId, note: `receipt corrected ${was} -> ${now}` };
      if (diff > 0) await addStock(tx, { ...ref, itemId: line.itemId, branchId: transfer.toBranchId, qty: diff, locationId: line.toLocationId, costMf: line.unitCostMf, expiresOn: line.expiresOn, source: "transfer", sourceRef: String(transfer.id) });
      else await consume(tx, { ...ref, itemId: line.itemId, branchId: transfer.toBranchId, qty: -diff, locationId: line.toLocationId, unitCostMf: line.unitCostMf });
      await tx.update(stockTransferLines).set({ qtyReceived: now }).where(eq(stockTransferLines.id, line.id));
      changed.push(line.itemId);
    }
    const note = [transfer.receiveNote, input.note?.trim()].filter(Boolean).join(" · ") || null;
    const [done] = await tx.update(stockTransfers).set({ confirmedAt: new Date(), confirmedBy: actor.staffId, receiveNote: note }).where(eq(stockTransfers.id, transferId)).returning();
    return {
      result: done,
      events: [...transferEvents(done), ...(changed.length ? [{ type: "stock.changed" as const, branchId: done.toBranchId, itemIds: changed, reason: "count" as const }] : [])],
      touches: changed.length ? [{ branchId: done.toBranchId, itemIds: changed }] : [],
    };
  });
}

/** The sender cancels a transfer still in transit; the stock goes back to the source. */
export async function cancelTransfer(actor: Actor, transferId: number) {
  assertNotOwner(actor);
  assertRole(actor, INVENTORY_ROLES);
  return run(async (tx) => {
    const [transfer] = await tx.select().from(stockTransfers).where(eq(stockTransfers.id, transferId)).for("update");
    if (!transfer) throw notFound("transfer", { transferId });
    assertBranch(actor, transfer.fromBranchId);
    if (transfer.status !== "sent") throw conflict("transfer_not_pending", "This transfer was already handled");
    const lines = await tx.select().from(stockTransferLines).where(eq(stockTransferLines.transferId, transferId));
    for (const line of lines) {
      await addStock(tx, { itemId: line.itemId, branchId: transfer.fromBranchId, qty: line.qtySent, costMf: line.unitCostMf, expiresOn: line.expiresOn, source: "return", sourceRef: `transfer:${transfer.id}`, type: "transfer_in", refType: "transfer", refId: transfer.id, staffId: actor.staffId, note: "cancelled" });
    }
    const [done] = await tx.update(stockTransfers).set({ status: "cancelled" }).where(eq(stockTransfers.id, transferId)).returning();
    const itemIds = lines.map((l) => l.itemId);
    const reopened = await reopenOrdersOf(tx, transferId);
    const orderEvents: BusEvent[] = reopened.flatMap((o) => [o.branchId, done.fromBranchId].map((branchId) => ({ type: "stock.order" as const, branchId, orderBranchId: o.branchId, orderId: o.id, status: "open" as const })));
    return { result: done, events: [...transferEvents(done), ...orderEvents, { type: "stock.changed", branchId: done.fromBranchId, itemIds, reason: "transfer_in" }], touches: [{ branchId: done.fromBranchId, itemIds }] };
  });
}

// --- waste & moves ------------------------------------------------------------------------------

export type WasteInput = { branchId: number; itemId: number; qty: number; reason: WasteReason; locationId?: number | null; batchId?: number | null; note?: string | null };

export async function recordWaste(actor: Actor, input: WasteInput) {
  assertNotOwner(actor);
  assertRole(actor, STOCK_STAFF_ROLES);
  assertBranch(actor, input.branchId);
  return run(async (tx) => {
    const item = await loadItem(tx, input.itemId);
    if (input.locationId) await locationAt(tx, input.locationId, input.branchId);
    if (input.batchId) {
      const [b] = await tx.select().from(stockBatches).where(eq(stockBatches.id, input.batchId));
      if (!b || b.branchId !== input.branchId || b.itemId !== item.id) throw invalid("invalid_batch", "Batch is not at this site");
    }
    const qty = positive(input.qty);
    await consume(tx, { itemId: item.id, branchId: input.branchId, qty, locationId: input.locationId ?? null, batchId: input.batchId ?? null, type: "waste", refType: "waste", reason: input.reason, note: input.note?.trim() || null, staffId: actor.staffId, unitCostMf: item.costMf });
    return {
      result: { itemId: item.id, qty, valueFils: Math.round(costFils(qty, item.costMf)) },
      events: [{ type: "stock.changed", branchId: input.branchId, itemIds: [item.id], reason: "waste" }],
      touches: [{ branchId: input.branchId, itemIds: [item.id] }],
    };
  });
}

/** Moves (part of) a batch to another location at the same site. */
export async function moveBatch(actor: Actor, input: { batchId: number; toLocationId: number; qty?: number | null }) {
  assertNotOwner(actor);
  assertRole(actor, STOCK_STAFF_ROLES);
  return run(async (tx) => {
    const [b] = await tx.select().from(stockBatches).where(eq(stockBatches.id, input.batchId)).for("update");
    if (!b) throw notFound("batch", { batchId: input.batchId });
    assertBranch(actor, b.branchId);
    await locationAt(tx, input.toLocationId, b.branchId);
    if (b.locationId === input.toLocationId) throw invalid("same_location", "Pick another location");
    if (b.qty <= 0) throw invalid("invalid_qty", "Nothing to move");
    const qty = input.qty == null ? b.qty : Math.min(positive(input.qty), b.qty);
    await consume(tx, { itemId: b.itemId, branchId: b.branchId, qty, batchId: b.id, type: "move", refType: "move", refId: b.id, staffId: actor.staffId, unitCostMf: b.costMf });
    const { batchId } = await addStock(tx, { itemId: b.itemId, branchId: b.branchId, qty, locationId: input.toLocationId, costMf: b.costMf, expiresOn: b.expiresOn, source: b.source, sourceRef: b.sourceRef, receivedAt: b.receivedAt, type: "move", refType: "move", refId: b.id, staffId: actor.staffId });
    return { result: { batchId, qty }, events: [{ type: "stock.changed", branchId: b.branchId, itemIds: [b.itemId], reason: "move" }], touches: [] };
  });
}

// --- production ---------------------------------------------------------------------------------

/**
 * `withoutRecipe` must be true to produce an item that has no prep recipe: nothing is deducted,
 * so the run is booked with this marker on its production_in movement and on the run's note.
 */
export type ProduceInput = { branchId: number; itemId: number; qty: number; expiresOn?: string | null; locationId?: number | null; note?: string | null; withoutRecipe?: boolean };

/** Marker written on the production_in movement (and the run's note) of a run made without a recipe. */
export const NO_RECIPE_NOTE = "no_recipe";

/**
 * Runs a prep recipe (inputs go out as production_out, the output comes in as production_in).
 * An item without a prep recipe is refused (`production_no_recipe`) unless the caller confirms
 * with `withoutRecipe: true`; then the output comes in without any deduction and the movement
 * carries the NO_RECIPE_NOTE marker. The output batch gets an expiry.
 */
export async function produce(actor: Actor, input: ProduceInput) {
  assertNotOwner(actor);
  assertRole(actor, INVENTORY_ROLES);
  assertBranch(actor, input.branchId);
  return run(async (tx) => {
    const item = await loadItem(tx, input.itemId);
    if (input.locationId) await locationAt(tx, input.locationId, input.branchId);
    const qty = positive(input.qty);
    const [prep] = await tx.select().from(prepRecipes).where(eq(prepRecipes.outputItemId, item.id));
    if (!prep && !input.withoutRecipe) throw invalid("production_no_recipe", "This item has no production recipe; confirm to produce it without deducting ingredients", { itemId: item.id });
    const touched = [item.id];
    let unitCostMf = item.costMf;
    const userNote = input.note?.trim() || null;
    const runNote = prep ? userNote : [NO_RECIPE_NOTE, userNote].filter(Boolean).join(" · ");
    const [run] = await tx
      .insert(productionRuns)
      .values({ branchId: input.branchId, itemId: item.id, prepId: prep?.id ?? null, qty, locationId: input.locationId ?? null, staffId: actor.staffId, note: runNote })
      .returning();
    if (prep) {
      const lines = await tx.select().from(prepRecipeLines).where(eq(prepRecipeLines.prepId, prep.id));
      const inputs = lines.length ? await tx.select({ id: stockItems.id, costMf: stockItems.costMf, track: stockItems.track }).from(stockItems).where(inArray(stockItems.id, lines.map((l) => l.itemId))) : [];
      const costs = new Map(inputs.map((i) => [i.id, i.costMf]));
      unitCostMf = prepUnitCostMf(lines, prep.yieldQty, costs);
      const factor = qty / prep.yieldQty;
      for (const l of [...lines].sort((a, b) => a.itemId - b.itemId)) {
        const meta = inputs.find((i) => i.id === l.itemId);
        if (!meta?.track) continue;
        await consume(tx, { itemId: l.itemId, branchId: input.branchId, qty: round4(l.qty * factor), type: "production_out", refType: "production", refId: run.id, staffId: actor.staffId, unitCostMf: meta.costMf });
        touched.push(l.itemId);
      }
      const [{ qty: onHand }] = await tx.select({ qty: sql<number>`coalesce(sum(${stockBatches.qty}), 0)::float8` }).from(stockBatches).where(eq(stockBatches.itemId, item.id));
      await tx.update(stockItems).set({ costMf: movingAverageMf(Number(onHand), item.costMf, qty, unitCostMf) }).where(eq(stockItems.id, item.id));
    }
    const expiresOn = input.expiresOn ?? defaultExpiry(item.shelfLifeDays);
    const { batchId } = await addStock(tx, { itemId: item.id, branchId: input.branchId, qty, locationId: input.locationId ?? null, costMf: unitCostMf, expiresOn, source: "production", sourceRef: String(run.id), type: "production_in", refType: "production", refId: run.id, staffId: actor.staffId, note: prep ? null : runNote });
    const [saved] = await tx.update(productionRuns).set({ costMf: unitCostMf, batchId, expiresOn }).where(eq(productionRuns.id, run.id)).returning();
    return { result: saved, events: [{ type: "stock.changed", branchId: input.branchId, itemIds: touched, reason: "production" }], touches: [{ branchId: input.branchId, itemIds: touched }] };
  });
}

// --- counts -------------------------------------------------------------------------------------

/** What the system expects at a location: items with stock there, plus items that default to it. */
export async function countSheet(branchId: number, locationId: number) {
  const items = await db.execute<{ id: number; name_ar: string; name_en: string; base_unit: "g" | "ml" | "pcs"; cost_mf: number; purchase_factor: string; purchase_unit_ar: string; purchase_unit_en: string; qty: number }>(sql`
    select i.id, i.name_ar, i.name_en, i.base_unit, i.cost_mf, i.purchase_factor, i.purchase_unit_ar, i.purchase_unit_en,
      coalesce((select sum(b.qty) from stock_batches b where b.item_id = i.id and b.branch_id = ${branchId} and b.location_id = ${locationId}), 0)::float8 as qty
    from stock_items i
    where i.active and i.track and (
      exists (select 1 from stock_batches b where b.item_id = i.id and b.branch_id = ${branchId} and b.location_id = ${locationId} and b.qty <> 0)
      or exists (select 1 from stock_item_sites s where s.item_id = i.id and s.branch_id = ${branchId} and s.default_location_id = ${locationId}))
    order by i.category, i.name_ar`);
  return items.rows.map((r) => ({
    itemId: r.id,
    nameAr: r.name_ar,
    nameEn: r.name_en,
    baseUnit: r.base_unit,
    costMf: Number(r.cost_mf),
    purchaseFactor: Number(r.purchase_factor),
    purchaseUnitAr: r.purchase_unit_ar,
    purchaseUnitEn: r.purchase_unit_en,
    expected: round4(Number(r.qty)),
  }));
}

export type CountInput = { branchId: number; locationId: number; blind?: boolean; note?: string | null; lines: { itemId: number; counted: number }[] };

/** Staff submit a count of one location; the expected qty is snapshotted now. A manager approves it later. */
export async function submitCount(actor: Actor, input: CountInput) {
  assertRole(actor, STOCK_STAFF_ROLES);
  assertBranch(actor, input.branchId);
  if (!input.lines.length) throw invalid("empty_count", "Count at least one item");
  return run(async (tx) => {
    await locationAt(tx, input.locationId, input.branchId);
    const sheet = new Map((await countSheet(input.branchId, input.locationId)).map((s) => [s.itemId, s]));
    const lines = [];
    let variance = 0;
    for (const l of input.lines) {
      if (!Number.isFinite(l.counted) || l.counted < 0) throw invalid("invalid_qty", "Counted qty can't be negative");
      const item = sheet.get(l.itemId) ?? (await loadItem(tx, l.itemId));
      const expected = "expected" in item ? item.expected : 0;
      const costMf = item.costMf;
      variance += costFils(round4(l.counted) - expected, costMf);
      lines.push({ itemId: l.itemId, expectedQty: expected, countedQty: round4(l.counted), unitCostMf: costMf });
    }
    const [count] = await tx
      .insert(stockCounts)
      .values({ branchId: input.branchId, locationId: input.locationId, blind: !!input.blind, staffId: actor.staffId, note: input.note?.trim() || null, varianceFils: Math.round(variance) })
      .returning();
    await tx.insert(stockCountLines).values(lines.map((l) => ({ ...l, countId: count.id })));
    return { result: count, events: [{ type: "stock.count", branchId: count.branchId, countId: count.id, locationId: count.locationId, status: "submitted" }], touches: [] };
  });
}

/** Approves a submitted count: posts count_adjust movements of (counted - expected) at that location. */
export async function approveCount(actor: Actor, countId: number, note?: string | null) {
  assertRole(actor, COUNT_APPROVER_ROLES);
  return run(async (tx) => {
    const [count] = await tx.select().from(stockCounts).where(eq(stockCounts.id, countId)).for("update");
    if (!count) throw notFound("count", { countId });
    assertBranch(actor, count.branchId);
    if (count.status !== "submitted") throw conflict("count_not_pending", "This count was already reviewed");
    const lines = await tx.select().from(stockCountLines).where(eq(stockCountLines.countId, countId));
    const touched: number[] = [];
    // Another count of this location approved after this one was taken already booked its
    // difference: without this, two counts of the same shelf would book the same loss twice.
    const booked = await tx.execute<{ item_id: number; qty: number }>(sql`
      select m.item_id, sum(m.qty)::float8 as qty from stock_movements m
      join stock_counts c on m.ref_type = 'count' and m.ref_id = c.id::text
      where m.type = 'count_adjust' and c.location_id = ${count.locationId} and c.id <> ${count.id} and m.created_at > ${count.submittedAt.toISOString()}::timestamptz
      group by m.item_id`);
    const already = new Map(booked.rows.map((b) => [b.item_id, Number(b.qty)]));
    for (const l of [...lines].sort((a, b) => a.itemId - b.itemId)) {
      const delta = round4(l.countedQty - l.expectedQty - (already.get(l.itemId) ?? 0));
      if (delta === 0) continue;
      const base = { itemId: l.itemId, branchId: count.branchId, type: "count_adjust" as const, refType: "count", refId: count.id, staffId: actor.staffId };
      if (delta > 0) {
        const item = await loadItem(tx, l.itemId);
        await addStock(tx, { ...base, qty: delta, locationId: count.locationId, costMf: l.unitCostMf, expiresOn: defaultExpiry(item.shelfLifeDays), source: "count", sourceRef: String(count.id) });
      } else {
        await consume(tx, { ...base, qty: -delta, locationId: count.locationId, unitCostMf: l.unitCostMf });
      }
      touched.push(l.itemId);
    }
    const [done] = await tx
      .update(stockCounts)
      .set({ status: "approved", reviewedBy: actor.staffId, reviewedAt: new Date(), note: note?.trim() || count.note })
      .where(eq(stockCounts.id, countId))
      .returning();
    return {
      result: done,
      events: [{ type: "stock.count", branchId: done.branchId, countId, locationId: done.locationId, status: "approved" }, ...(touched.length ? [{ type: "stock.changed" as const, branchId: done.branchId, itemIds: touched, reason: "count" as const }] : [])],
      touches: [{ branchId: done.branchId, itemIds: touched }],
    };
  });
}

export async function rejectCount(actor: Actor, countId: number, note?: string | null) {
  assertRole(actor, COUNT_APPROVER_ROLES);
  return run(async (tx) => {
    const [count] = await tx.select().from(stockCounts).where(eq(stockCounts.id, countId)).for("update");
    if (!count) throw notFound("count", { countId });
    assertBranch(actor, count.branchId);
    if (count.status !== "submitted") throw conflict("count_not_pending", "This count was already reviewed");
    const [done] = await tx.update(stockCounts).set({ status: "rejected", reviewedBy: actor.staffId, reviewedAt: new Date(), note: note?.trim() || count.note }).where(eq(stockCounts.id, countId)).returning();
    // The owner's request this count answered is open again: it still needs a good count.
    await tx
      .update(countRequests)
      .set({ doneAt: null })
      .where(sql`${countRequests.branchId} = ${count.branchId} and ${countRequests.cancelledAt} is null and ${countRequests.doneAt} is not null and ${countRequests.createdAt} <= ${count.submittedAt.toISOString()}::timestamptz and (${countRequests.locationId} is null or ${countRequests.locationId} = ${count.locationId})`);
    return { result: done, events: [{ type: "stock.count", branchId: done.branchId, countId, locationId: done.locationId, status: "rejected" }], touches: [] };
  });
}

// --- temperatures -------------------------------------------------------------------------------

/** Staff log a manual reading. Out of range opens an alert (one open alert per location). */
export async function logTemperature(actor: Actor, input: { locationId: number; temp: number }) {
  assertNotOwner(actor);
  assertRole(actor, TEMP_ROLES);
  if (!Number.isFinite(input.temp) || input.temp < -40 || input.temp > 60) throw invalid("invalid_temp", "Temperature must be between -40 and 60");
  return run(async (tx) => {
    const [loc] = await tx.select().from(storageLocations).where(eq(storageLocations.id, input.locationId));
    if (!loc) throw notFound("location", { locationId: input.locationId });
    assertBranch(actor, loc.branchId);
    if (loc.tempMin === null && loc.tempMax === null) throw invalid("not_cold_location", "This location has no temperature range");
    const t = Math.round(input.temp * 10) / 10;
    const outOfRange = !tempInRange(t, loc.tempMin, loc.tempMax);
    const [log] = await tx.insert(tempLogs).values({ locationId: loc.id, branchId: loc.branchId, temp: t, outOfRange, staffId: actor.staffId }).returning();
    const events: BusEvent[] = [{ type: "stock.temp", branchId: loc.branchId, locationId: loc.id, temp: t, outOfRange }];
    let alertId: number | null = null;
    if (outOfRange) {
      const [created] = await tx.insert(tempAlerts).values({ locationId: loc.id, branchId: loc.branchId, logId: log.id, temp: t }).onConflictDoNothing().returning();
      if (created) alertId = created.id;
      else {
        const [open] = await tx.update(tempAlerts).set({ temp: t, logId: log.id }).where(and(eq(tempAlerts.locationId, loc.id), eq(tempAlerts.status, "open"))).returning();
        alertId = open?.id ?? null;
      }
      if (alertId) events.push({ type: "stock.alert", branchId: loc.branchId, alertId, locationId: loc.id, temp: t, status: "open" });
    }
    return { result: { log, outOfRange, alertId, range: { min: loc.tempMin, max: loc.tempMax } }, events, touches: [] };
  });
}

/** A manager marks an alert resolved, with a note ("door was left open"). */
export async function resolveTempAlert(actor: Actor, alertId: number, note: string) {
  assertNotOwner(actor);
  assertRole(actor, APPROVER_ROLES);
  const text = note?.trim();
  if (!text) throw invalid("note_required", "Write what was done");
  return run(async (tx) => {
    const [alert] = await tx.select().from(tempAlerts).where(eq(tempAlerts.id, alertId)).for("update");
    if (!alert) throw notFound("alert", { alertId });
    assertBranch(actor, alert.branchId);
    if (alert.status !== "open") throw conflict("alert_resolved", "Already resolved");
    const [done] = await tx.update(tempAlerts).set({ status: "resolved", resolvedBy: actor.staffId, resolvedAt: new Date(), note: text }).where(eq(tempAlerts.id, alertId)).returning();
    return { result: done, events: [{ type: "stock.alert", branchId: done.branchId, alertId, locationId: done.locationId, temp: done.temp, status: "resolved" }], touches: [] };
  });
}

// --- site settings ------------------------------------------------------------------------------

/** Turns auto-hide on/off for a store branch and re-checks every product there. */
export async function setSiteAutoHide(actor: Actor, branchId: number, on: boolean) {
  assertRole(actor, APPROVER_ROLES);
  assertBranch(actor, branchId);
  const [b] = await db.update(branches).set({ stockAutoHide: on }).where(and(eq(branches.id, branchId), ne(branches.kind, "kitchen"))).returning();
  if (!b) throw notFound("branch", { branchId });
  const { recomputeAvailability } = await import("./stock");
  await recomputeAvailability(branchId);
  emit({ type: "stock.changed", branchId, itemIds: [], reason: "settings" });
  return b;
}

/** Sets an item's par and default location at a site. */
export async function setItemSite(actor: Actor, input: { itemId: number; branchId: number; par: number; defaultLocationId?: number | null }) {
  assertRole(actor, INVENTORY_ROLES);
  assertBranch(actor, input.branchId);
  if (!Number.isFinite(input.par) || input.par < 0) throw invalid("invalid_qty", "Par can't be negative");
  return db.transaction(async (tx) => {
    await loadItem(tx, input.itemId);
    if (input.defaultLocationId) await locationAt(tx, input.defaultLocationId, input.branchId);
    const values = { itemId: input.itemId, branchId: input.branchId, par: round4(input.par), defaultLocationId: input.defaultLocationId ?? null };
    const [row] = await tx.insert(stockItemSites).values(values).onConflictDoUpdate({ target: [stockItemSites.itemId, stockItemSites.branchId], set: { par: values.par, defaultLocationId: values.defaultLocationId } }).returning();
    return row;
  });
}

/** Sets only an item's default (consumption) location at a site; keeps its par (0 for a new site row). */
export async function setItemDefaultLocation(actor: Actor, input: { itemId: number; branchId: number; locationId: number | null }) {
  assertRole(actor, INVENTORY_ROLES);
  assertBranch(actor, input.branchId);
  return db.transaction(async (tx) => {
    await loadItem(tx, input.itemId);
    if (input.locationId) {
      const loc = await locationAt(tx, input.locationId, input.branchId);
      if (!loc.active) throw invalid("invalid_location", "This location is turned off", { locationId: input.locationId });
    }
    const [row] = await tx
      .insert(stockItemSites)
      .values({ itemId: input.itemId, branchId: input.branchId, par: 0, defaultLocationId: input.locationId })
      .onConflictDoUpdate({ target: [stockItemSites.itemId, stockItemSites.branchId], set: { defaultLocationId: input.locationId } })
      .returning();
    return row;
  });
}

/** Item ids and on-hand at a site (re-exported for routes that need a quick lookup). */
export { onHandAt };

/** Locations of a site, in display order. */
export async function listLocations(branchId: number) {
  return db.select().from(storageLocations).where(eq(storageLocations.branchId, branchId)).orderBy(asc(storageLocations.sort), asc(storageLocations.id));
}

/**
 * The bakery's stock keeper sets how much of an item is on hand right now. The difference is booked
 * as a count adjustment (added as a batch, or taken FIFO), so reports and the dispatch plan follow.
 */
export async function setStockLevel(actor: Actor, input: { itemId: number; qty: number }): Promise<{ itemId: number; onHand: number }> {
  assertNotOwner(actor);
  assertRole(actor, ["kitchen", "owner", "manager"]);
  if (actor.branchId === null) throw invalid("branch_required", "Choose a branch");
  const branchId = actor.branchId;
  if (!Number.isFinite(input.qty) || input.qty < 0) throw invalid("invalid_quantity", "Quantity can't be negative");
  return run(async (tx) => {
    const site = await siteOf(tx, branchId);
    if (site.kind !== "kitchen") throw invalid("not_bakery", "Stock levels are set at the central bakery");
    const item = await loadItem(tx, input.itemId);
    // One update at a time per item, so two taps can't book the same difference twice.
    await tx.execute(sql`select pg_advisory_xact_lock(7401, ${input.itemId})`);
    const now = (await onHandAt(tx, branchId, [input.itemId])).get(input.itemId) ?? 0;
    const qty = round4(input.qty);
    const delta = round4(qty - now);
    if (delta === 0) return { result: { itemId: input.itemId, onHand: now }, events: [], touches: [] };
    const base = { itemId: input.itemId, branchId, type: "count_adjust" as const, refType: "stock_level", refId: null, staffId: actor.staffId };
    if (delta > 0) await addStock(tx, { ...base, qty: delta, expiresOn: defaultExpiry(item.shelfLifeDays), source: "count" });
    else await consume(tx, { ...base, qty: -delta });
    return {
      result: { itemId: input.itemId, onHand: qty },
      events: [{ type: "stock.changed", branchId, itemIds: [input.itemId], reason: "count" }],
      touches: [{ branchId, itemIds: [input.itemId] }],
    };
  });
}
