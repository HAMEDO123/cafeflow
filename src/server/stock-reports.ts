import "server-only";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  branches,
  productionRuns,
  products,
  productStockOut,
  stockCounts,
  stockItems,
  stockItemSites,
  stockTransfers,
  storageLocations,
  supplierItems,
  suppliers,
  tempAlerts,
  type MovementType,
} from "@/db/schema";
import { NO_RECIPE_NOTE } from "./stock-ops";
import { onOrderFromSuppliers } from "./purchase-orders";
import { costFils, daysOfCover, dispatchNeed, levelOf, reorderSuggestion, round4, type StockLevel } from "./stock-math";
import { addDays, ammanDate, businessDate } from "./time";

/**
 * Inventory reads for the admin screens, the dashboard and the /stock app.
 * `branchId: null` means every store branch (the "كل الفروع" chip); the bakery is a site of its own.
 */

const MISSING_READING_HOURS = 12;
const USAGE_DAYS = 7;

type ScopeIds = number[];

async function scope(branchId: number | null): Promise<ScopeIds> {
  if (branchId !== null) return [branchId];
  const rows = await db.select({ id: branches.id }).from(branches).where(and(eq(branches.kind, "store"), eq(branches.active, true)));
  return rows.map((r) => r.id);
}

const inScope = (col: string, ids: ScopeIds) => sql.raw(`${col} in (${ids.length ? ids.map((n) => Number(n)).join(",") : "0"})`);

export type InventoryRow = {
  itemId: number;
  nameAr: string;
  nameEn: string;
  category: string;
  baseUnit: "g" | "ml" | "pcs";
  purchaseUnitAr: string;
  purchaseUnitEn: string;
  purchaseFactor: number;
  costMf: number;
  isPrepared: boolean;
  track: boolean;
  onHand: number;
  par: number;
  avgDaily: number;
  daysCover: number | null;
  level: StockLevel;
  valueFils: number;
  locations: { id: number; nameAr: string; nameEn: string }[];
  defaultLocationId: number | null;
};

/** Items at the site(s): on hand, par, 7-day average usage, days of cover and status. */
export async function inventoryItems(branchId: number | null): Promise<InventoryRow[]> {
  const ids = await scope(branchId);
  const rows = await db.execute<{
    id: number;
    name_ar: string;
    name_en: string;
    category: string;
    base_unit: "g" | "ml" | "pcs";
    purchase_unit_ar: string;
    purchase_unit_en: string;
    purchase_factor: string;
    cost_mf: number;
    is_prepared: boolean;
    track: boolean;
    on_hand: number;
    par: number;
    used: number;
    default_location_id: number | null;
  }>(sql`
    with sites as (select item_id, sum(par)::float8 par, min(default_location_id) default_location_id from stock_item_sites where ${inScope("branch_id", ids)} group by item_id),
    oh as (select item_id, sum(qty)::float8 on_hand from stock_batches where ${inScope("branch_id", ids)} group by item_id),
    us as (select item_id, (-sum(qty))::float8 used from stock_movements
           where ${inScope("branch_id", ids)} and type in ('sale','sale_reversal','production_out') and created_at > now() - interval '${sql.raw(String(USAGE_DAYS))} days' group by item_id)
    select i.id, i.name_ar, i.name_en, i.category, i.base_unit, i.purchase_unit_ar, i.purchase_unit_en, i.purchase_factor, i.cost_mf, i.is_prepared, i.track,
      coalesce(oh.on_hand, 0) on_hand, coalesce(sites.par, 0) par, coalesce(us.used, 0) used, sites.default_location_id
    from stock_items i
    left join sites on sites.item_id = i.id
    left join oh on oh.item_id = i.id
    left join us on us.item_id = i.id
    where i.active and (sites.item_id is not null or coalesce(oh.on_hand, 0) <> 0)
    order by i.category, i.name_ar`);
  const locs = await db.execute<{ item_id: number; id: number; name_ar: string; name_en: string }>(sql`
    select distinct b.item_id, l.id, l.name_ar, l.name_en, l.sort from stock_batches b join storage_locations l on l.id = b.location_id
    where ${inScope("b.branch_id", ids)} and b.qty <> 0 order by l.sort`);
  const locBy = new Map<number, InventoryRow["locations"]>();
  for (const l of locs.rows) {
    const list = locBy.get(l.item_id) ?? [];
    if (!list.some((x) => x.nameAr === l.name_ar)) list.push({ id: l.id, nameAr: l.name_ar, nameEn: l.name_en });
    locBy.set(l.item_id, list);
  }
  return rows.rows.map((r) => {
    const onHand = round4(Number(r.on_hand));
    const par = round4(Number(r.par));
    const avgDaily = Math.max(0, Number(r.used)) / USAGE_DAYS;
    return {
      itemId: r.id,
      nameAr: r.name_ar,
      nameEn: r.name_en,
      category: r.category,
      baseUnit: r.base_unit,
      purchaseUnitAr: r.purchase_unit_ar,
      purchaseUnitEn: r.purchase_unit_en,
      purchaseFactor: Number(r.purchase_factor),
      costMf: Number(r.cost_mf),
      isPrepared: r.is_prepared,
      track: r.track,
      onHand,
      par,
      avgDaily,
      daysCover: daysOfCover(onHand, avgDaily),
      level: r.track ? levelOf(onHand, par) : "ok",
      valueFils: Math.round(costFils(Math.max(0, onHand), Number(r.cost_mf))),
      locations: locBy.get(r.id) ?? [],
      defaultLocationId: r.default_location_id,
    };
  });
}

export type InventoryKpis = { valueFils: number; low: number; out: number; hiddenProducts: number; wasteTodayFils: number; salesTodayFils: number; inTransit: number };

export async function inventoryKpis(branchId: number | null, rows?: InventoryRow[]): Promise<InventoryKpis> {
  const ids = await scope(branchId);
  const items = rows ?? (await inventoryItems(branchId));
  const today = businessDate(); // the 04:00 day, like every report
  const [waste, hidden, transit, sales] = await Promise.all([
    db.execute<{ v: number }>(sql`select coalesce(sum(-qty * unit_cost_mf), 0)::float8 / 1000 v from stock_movements where type = 'waste' and ${inScope("branch_id", ids)} and ((created_at at time zone 'Asia/Amman') - interval '4 hours')::date = ${today}::date`),
    db.execute<{ n: number }>(sql`select count(*)::int n from product_stock_out where ${inScope("branch_id", ids)}`),
    db.execute<{ n: number }>(sql`select count(*)::int n from stock_transfers where status = 'sent' and ${inScope("to_branch_id", ids)}`),
    db.execute<{ v: number }>(sql`select coalesce(sum(total), 0)::int v from orders where status not in ('cancelled', 'pending') and ${inScope("branch_id", ids)} and business_date = ${today}::date`),
  ]);
  return {
    valueFils: items.reduce((s, r) => s + r.valueFils, 0),
    low: items.filter((r) => r.level === "low").length,
    out: items.filter((r) => r.level === "out").length,
    hiddenProducts: Number(hidden.rows[0]?.n ?? 0),
    wasteTodayFils: Math.round(Number(waste.rows[0]?.v ?? 0)),
    salesTodayFils: Number(sales.rows[0]?.v ?? 0),
    inTransit: Number(transit.rows[0]?.n ?? 0),
  };
}

/** The item drawer: stock by location (with batches), 7-day usage per day and the latest movements. */
export async function itemDetail(itemId: number, branchId: number | null) {
  const ids = await scope(branchId);
  const [item] = await db.select().from(stockItems).where(eq(stockItems.id, itemId));
  if (!item) return null;
  const batches = await db.execute<{ id: number; qty: number; expires_on: string | null; location_id: number | null; name_ar: string | null; name_en: string | null; branch_ar: string; branch_en: string; source: string }>(sql`
    select b.id, b.qty::float8 qty, b.expires_on::text, b.location_id, l.name_ar, l.name_en, br.name_ar branch_ar, br.name_en branch_en, b.source
    from stock_batches b left join storage_locations l on l.id = b.location_id join branches br on br.id = b.branch_id
    where b.item_id = ${itemId} and ${inScope("b.branch_id", ids)} and b.qty <> 0
    order by l.sort nulls last, b.expires_on nulls last`);
  const byLoc = new Map<string, { nameAr: string; nameEn: string; qty: number; batches: { id: number; qty: number; expiresOn: string | null }[] }>();
  for (const b of batches.rows) {
    const multi = ids.length > 1;
    const key = `${multi ? b.branch_ar : ""}|${b.location_id ?? 0}`;
    const nameAr = `${multi ? b.branch_ar + " · " : ""}${b.name_ar ?? "بدون مكان"}`;
    const nameEn = `${multi ? b.branch_en + " · " : ""}${b.name_en ?? "No location"}`;
    const entry = byLoc.get(key) ?? { nameAr, nameEn, qty: 0, batches: [] };
    entry.qty = round4(entry.qty + Number(b.qty));
    entry.batches.push({ id: b.id, qty: round4(Number(b.qty)), expiresOn: b.expires_on });
    byLoc.set(key, entry);
  }
  const usage = await db.execute<{ d: string; used: number }>(sql`
    select (created_at at time zone 'Asia/Amman')::date::text d, (-sum(qty))::float8 used from stock_movements
    where item_id = ${itemId} and ${inScope("branch_id", ids)} and type in ('sale','sale_reversal','production_out') and created_at > now() - interval '8 days'
    group by 1`);
  const today = ammanDate();
  const days = Array.from({ length: USAGE_DAYS }, (_, i) => addDays(today, i - (USAGE_DAYS - 1)));
  const usageDays = days.map((d) => ({ date: d, qty: round4(Math.max(0, Number(usage.rows.find((u) => u.d === d)?.used ?? 0))) }));
  const moves = await listMovements({ branchId, itemId, limit: 20 });
  const rows = (await inventoryItems(branchId)).find((r) => r.itemId === itemId) ?? null;
  return { item, row: rows, locations: [...byLoc.values()], usage: usageDays, movements: moves };
}

export type MovementGroup = {
  key: string;
  type: MovementType;
  at: string;
  branchAr: string;
  branchEn: string;
  staff: string | null;
  refType: string | null;
  refId: string | null;
  /** For sales: the product and order. */
  titleAr: string | null;
  titleEn: string | null;
  orderNumber: number | null;
  reason: string | null;
  note: string | null;
  lines: { itemId: number; nameAr: string; nameEn: string; baseUnit: "g" | "ml" | "pcs"; qty: number; locationAr: string | null; locationEn: string | null }[];
  valueFils: number;
};

/** Latest movements grouped by what caused them (one sale line, one receipt, one transfer...). */
export async function listMovements(filter: { branchId: number | null; type?: MovementType | "all"; itemId?: number; limit?: number; /** YYYY-MM-DD, Amman time: that day only */ day?: string }): Promise<MovementGroup[]> {
  const ids = await scope(filter.branchId);
  const limit = Math.min(filter.limit ?? 40, 200);
  const rows = await db.execute<{
    id: number;
    type: MovementType;
    qty: number;
    unit_cost_mf: number;
    ref_type: string | null;
    ref_id: string | null;
    reason: string | null;
    note: string | null;
    created_at: string;
    item_id: number;
    name_ar: string;
    name_en: string;
    base_unit: "g" | "ml" | "pcs";
    loc_ar: string | null;
    loc_en: string | null;
    branch_ar: string;
    branch_en: string;
    staff: string | null;
    oi_name_ar: string | null;
    oi_name_en: string | null;
    oi_size_ar: string | null;
    oi_size_en: string | null;
    oi_qty: number | null;
    order_number: number | null;
  }>(sql`
    select m.id, m.type, m.qty::float8 qty, m.unit_cost_mf, m.ref_type, m.ref_id, m.reason, m.note, m.created_at,
      i.id item_id, i.name_ar, i.name_en, i.base_unit, l.name_ar loc_ar, l.name_en loc_en, br.name_ar branch_ar, br.name_en branch_en, s.name staff,
      oi.name_ar oi_name_ar, oi.name_en oi_name_en, oi.size->>'nameAr' oi_size_ar, oi.size->>'nameEn' oi_size_en, oi.qty oi_qty, o.number order_number
    from stock_movements m
    join stock_items i on i.id = m.item_id
    join branches br on br.id = m.branch_id
    left join storage_locations l on l.id = m.location_id
    left join staff s on s.id = m.staff_id
    left join order_items oi on oi.id = m.order_item_id
    left join orders o on o.id = oi.order_id
    where ${inScope("m.branch_id", ids)}
      ${filter.type && filter.type !== "all" ? sql`and m.type = ${filter.type}` : sql``}
      ${filter.itemId ? sql`and m.item_id = ${filter.itemId}` : sql``}
      ${filter.day ? sql`and (m.created_at at time zone 'Asia/Amman')::date = ${filter.day}::date` : sql``}
    order by m.created_at desc, m.id desc
    limit ${limit * 8}`);
  const groups: MovementGroup[] = [];
  const index = new Map<string, MovementGroup>();
  for (const r of rows.rows) {
    const key = r.ref_type && r.ref_id ? `${r.type}:${r.ref_type}:${r.ref_id}` : `m${r.id}`;
    let g = index.get(key);
    if (!g) {
      if (groups.length >= limit) continue;
      const size = r.oi_size_ar ? ` ${r.oi_size_ar}` : "";
      const sizeEn = r.oi_size_en ? ` ${r.oi_size_en}` : "";
      g = {
        key,
        type: r.type,
        at: new Date(r.created_at).toISOString(),
        branchAr: r.branch_ar,
        branchEn: r.branch_en,
        staff: r.staff,
        refType: r.ref_type,
        refId: r.ref_id,
        titleAr: r.oi_name_ar ? `${r.oi_name_ar}${size} ×${r.oi_qty}` : null,
        titleEn: r.oi_name_en ? `${r.oi_name_en}${sizeEn} ×${r.oi_qty}` : null,
        orderNumber: r.order_number,
        reason: r.reason,
        note: r.note,
        lines: [],
        valueFils: 0,
      };
      index.set(key, g);
      groups.push(g);
    }
    // Moving a batch is one quantity out and the same in: show what moved, not the sum (zero).
    if (r.type === "move" && Number(r.qty) < 0) continue;
    const existing = g.lines.find((l) => l.itemId === r.item_id);
    if (existing) existing.qty = round4(existing.qty + Number(r.qty));
    else g.lines.push({ itemId: r.item_id, nameAr: r.name_ar, nameEn: r.name_en, baseUnit: r.base_unit, qty: round4(Number(r.qty)), locationAr: r.loc_ar, locationEn: r.loc_en });
    g.valueFils += costFils(Number(r.qty), Number(r.unit_cost_mf));
  }
  for (const g of groups) g.valueFils = Math.round(g.valueFils);
  return groups;
}

/**
 * Suggested reorder list: tracked items under par, in whole purchase units, with their suppliers.
 * What is already on its way counts as stock (supplier orders not received, bakery requests not
 * sent, transfers not received), so an item ordered once doesn't come back until it's late.
 * `source`: who to order it from: its suppliers, else the central bakery when the bakery keeps it.
 */
export async function reorderList(branchId: number | null) {
  const all = (await inventoryItems(branchId)).filter((r) => r.track && !r.isPrepared && r.par > 0);
  const ids = all.map((r) => r.itemId);
  if (!ids.length) return { rows: [], onOrderCount: 0 };
  const branchCond = branchId ? sql`and o.branch_id = ${branchId}` : sql``;
  const transitCond = branchId ? sql`and t.to_branch_id = ${branchId}` : sql``;
  const [fromSuppliers, bakeryAsked, transit, kitchenKept, links, here] = await Promise.all([
    onOrderFromSuppliers(branchId),
    db.execute<{ item_id: number; qty: number }>(sql`select l.item_id, sum(l.qty)::float8 qty from stock_order_lines l join stock_orders o on o.id = l.order_id where o.status = 'open' ${branchCond} group by 1`),
    db.execute<{ item_id: number; qty: number }>(sql`select l.item_id, sum(l.qty_sent)::float8 qty from stock_transfer_lines l join stock_transfers t on t.id = l.transfer_id where t.status = 'sent' ${transitCond} group by 1`),
    db.select({ itemId: stockItemSites.itemId }).from(stockItemSites).innerJoin(branches, eq(branches.id, stockItemSites.branchId)).where(and(eq(branches.kind, "kitchen"), eq(branches.active, true), inArray(stockItemSites.itemId, ids))),
    db.select({ itemId: supplierItems.itemId, supplierId: suppliers.id, name: suppliers.name, phone: suppliers.phone }).from(supplierItems).innerJoin(suppliers, eq(suppliers.id, supplierItems.supplierId)).where(and(eq(suppliers.active, true), inArray(supplierItems.itemId, ids))),
    branchId ? db.select({ kind: branches.kind }).from(branches).where(eq(branches.id, branchId)) : Promise.resolve([{ kind: "store" as const }]),
  ]);
  const onOrder = new Map<number, number>(fromSuppliers);
  for (const r of [...bakeryAsked.rows, ...transit.rows]) onOrder.set(r.item_id, (onOrder.get(r.item_id) ?? 0) + Number(r.qty));
  const atBakery = new Set(kitchenKept.map((k) => k.itemId));
  const isStore = here[0]?.kind !== "kitchen";
  let onOrderCount = 0;
  const rows = all
    .filter((r) => r.onHand < r.par)
    .flatMap((r) => {
      const coming = round4(onOrder.get(r.itemId) ?? 0);
      const s = reorderSuggestion(r.onHand + coming, r.par, r.purchaseFactor);
      if (!s) {
        onOrderCount++;
        return [];
      }
      const own = links.filter((l) => l.itemId === r.itemId).map(({ supplierId, name, phone }) => ({ supplierId, name, phone }));
      const source: "supplier" | "bakery" | "none" = own.length ? "supplier" : isStore && atBakery.has(r.itemId) ? "bakery" : "none";
      return [{ ...r, onOrder: coming, source, suggestBase: s.baseQty, suggestPurchase: s.purchaseQty, suggestFils: Math.round(costFils(s.baseQty, r.costMf)), suppliers: own }];
    })
    .sort((a, b) => a.onHand / Math.max(a.par, 1e-9) - b.onHand / Math.max(b.par, 1e-9));
  return { rows, onOrderCount };
}

/** Bakery daily dispatch plan: per store branch, the bakery's items with par - on hand - in transit > 0. */
export async function dispatchPlan(kitchenId: number) {
  const stores = await db.select().from(branches).where(and(eq(branches.kind, "store"), eq(branches.active, true))).orderBy(asc(branches.sort));
  const catalog = await db.execute<{ item_id: number; name_ar: string; name_en: string; base_unit: "g" | "ml" | "pcs"; kitchen_qty: number }>(sql`
    select s.item_id, i.name_ar, i.name_en, i.base_unit, coalesce((select sum(qty) from stock_batches b where b.item_id = s.item_id and b.branch_id = ${kitchenId}), 0)::float8 kitchen_qty
    from stock_item_sites s join stock_items i on i.id = s.item_id
    where s.branch_id = ${kitchenId} and i.active and (i.category = 'bakery' or i.is_prepared) order by i.category, i.name_ar`);
  const itemIds = catalog.rows.map((c) => c.item_id);
  if (!itemIds.length) return { stores: [], kitchen: [] };
  const idList = itemIds.join(",");
  const [pars, onHand, transit] = await Promise.all([
    db.execute<{ item_id: number; branch_id: number; par: number }>(sql.raw(`select item_id, branch_id, par::float8 par from stock_item_sites where item_id in (${idList})`)),
    db.execute<{ item_id: number; branch_id: number; qty: number }>(sql.raw(`select item_id, branch_id, sum(qty)::float8 qty from stock_batches where item_id in (${idList}) group by 1, 2`)),
    db.execute<{ item_id: number; branch_id: number; qty: number }>(sql.raw(`select l.item_id, t.to_branch_id branch_id, sum(l.qty_sent)::float8 qty from stock_transfer_lines l join stock_transfers t on t.id = l.transfer_id where t.status = 'sent' and l.item_id in (${idList}) group by 1, 2`)),
  ]);
  const get = (rows: { item_id: number; branch_id: number }[], item: number, branch: number, key: "par" | "qty") => Number((rows.find((r) => r.item_id === item && r.branch_id === branch) as Record<string, unknown> | undefined)?.[key] ?? 0);
  return {
    kitchen: catalog.rows.map((c) => ({ itemId: c.item_id, nameAr: c.name_ar, nameEn: c.name_en, baseUnit: c.base_unit, qty: round4(Number(c.kitchen_qty)) })),
    stores: stores.map((b) => ({
      branchId: b.id,
      nameAr: b.nameAr,
      nameEn: b.nameEn,
      lines: catalog.rows
        .map((c) => {
          const par = get(pars.rows, c.item_id, b.id, "par");
          const has = get(onHand.rows, c.item_id, b.id, "qty");
          const coming = get(transit.rows, c.item_id, b.id, "qty");
          return { itemId: c.item_id, nameAr: c.name_ar, nameEn: c.name_en, baseUnit: c.base_unit, par, onHand: round4(has), inTransit: round4(coming), need: Math.ceil(dispatchNeed(par, has, coming)) };
        })
        .filter((l) => l.need > 0),
    })),
  };
}

export async function listTransfers(filter: { branchId: number | null; status?: "sent" | "received" | "cancelled"; direction?: "in" | "out" | "any"; limit?: number }) {
  const ids = await scope(filter.branchId);
  const conds = [];
  if (filter.status) conds.push(eq(stockTransfers.status, filter.status));
  const dir = filter.direction ?? "any";
  if (dir === "in") conds.push(inArray(stockTransfers.toBranchId, ids));
  else if (dir === "out") conds.push(inArray(stockTransfers.fromBranchId, ids));
  else if (filter.branchId !== null) conds.push(or(inArray(stockTransfers.toBranchId, ids), inArray(stockTransfers.fromBranchId, ids))!);
  return db.query.stockTransfers.findMany({
    where: conds.length ? and(...conds) : undefined,
    orderBy: [desc(stockTransfers.sentAt)],
    limit: Math.min(filter.limit ?? 30, 100),
    with: {
      lines: { with: { item: { columns: { nameAr: true, nameEn: true, baseUnit: true } } } },
      from: { columns: { nameAr: true, nameEn: true, kind: true } },
      to: { columns: { nameAr: true, nameEn: true, kind: true } },
      sender: { columns: { name: true } },
      receiver: { columns: { name: true } },
      confirmer: { columns: { name: true } },
    },
  });
}

/** Shipments counted in at a branch that its manager hasn't confirmed yet (one branch, or every branch). */
export async function receiptsToConfirm(branchId: number | null) {
  const ids = await scope(branchId);
  return db.query.stockTransfers.findMany({
    where: and(eq(stockTransfers.status, "received"), isNull(stockTransfers.confirmedAt), inArray(stockTransfers.toBranchId, ids)),
    orderBy: [desc(stockTransfers.receivedAt)],
    limit: 50,
    with: {
      lines: { with: { item: { columns: { nameAr: true, nameEn: true, baseUnit: true } } } },
      from: { columns: { nameAr: true, nameEn: true, kind: true } },
      to: { columns: { nameAr: true, nameEn: true, kind: true } },
      sender: { columns: { name: true } },
      receiver: { columns: { name: true } },
    },
  });
}

export async function listCounts(filter: { branchId: number | null; status?: "submitted" | "approved" | "rejected"; limit?: number }) {
  const conds = filter.branchId === null ? [] : [eq(stockCounts.branchId, filter.branchId)];
  if (filter.status) conds.push(eq(stockCounts.status, filter.status));
  return db.query.stockCounts.findMany({
    where: conds.length ? and(...conds) : undefined,
    orderBy: [desc(stockCounts.submittedAt)],
    limit: Math.min(filter.limit ?? 30, 100),
    with: {
      lines: { with: { item: { columns: { nameAr: true, nameEn: true, baseUnit: true } } } },
      location: { columns: { nameAr: true, nameEn: true } },
      branch: { columns: { nameAr: true, nameEn: true } },
      staff: { columns: { name: true } },
      reviewer: { columns: { name: true } },
    },
  });
}

export async function listProductionRuns(branchId: number, limit = 20) {
  const rows = await db
    .select({ run: productionRuns, nameAr: stockItems.nameAr, nameEn: stockItems.nameEn, baseUnit: stockItems.baseUnit })
    .from(productionRuns)
    .innerJoin(stockItems, eq(stockItems.id, productionRuns.itemId))
    .where(eq(productionRuns.branchId, branchId))
    .orderBy(desc(productionRuns.createdAt))
    .limit(limit);
  return rows.map((r) => ({ ...r.run, nameAr: r.nameAr, nameEn: r.nameEn, baseUnit: r.baseUnit, withoutRecipe: !r.run.prepId && (r.run.note ?? "").startsWith(NO_RECIPE_NOTE) }));
}

/** Finished goods kept at a kitchen site (category bakery) that have no production (prep) recipe yet. */
export async function missingProductionRecipes(kitchenId: number) {
  const rows = await db.execute<{ id: number; name_ar: string; name_en: string; base_unit: "g" | "ml" | "pcs"; on_hand: number; free_runs: number }>(sql`
    select i.id, i.name_ar, i.name_en, i.base_unit,
      coalesce((select sum(b.qty) from stock_batches b where b.item_id = i.id and b.branch_id = ${kitchenId}), 0)::float8 on_hand,
      (select count(*) from production_runs r where r.item_id = i.id and r.branch_id = ${kitchenId} and r.prep_id is null and r.note like ${NO_RECIPE_NOTE + "%"})::int free_runs
    from stock_item_sites s join stock_items i on i.id = s.item_id
    where s.branch_id = ${kitchenId} and i.active and i.category = 'bakery'
      and not exists (select 1 from prep_recipes p where p.output_item_id = i.id)
    order by i.name_ar`);
  return rows.rows.map((r) => ({ itemId: r.id, nameAr: r.name_ar, nameEn: r.name_en, baseUnit: r.base_unit, onHand: round4(Number(r.on_hand)), freeRuns: Number(r.free_runs) }));
}

// --- fridges ------------------------------------------------------------------------------------

export type FridgeCard = {
  id: number;
  nameAr: string;
  nameEn: string;
  type: "fridge" | "freezer" | "display" | "dry" | "bar";
  tempMin: number | null;
  tempMax: number | null;
  cold: boolean;
  last: { temp: number; at: string; outOfRange: boolean } | null;
  history: { temp: number; at: string; outOfRange: boolean }[];
  state: "ok" | "alert" | "missing" | "none";
  missingReading: boolean;
  alert: { id: number; temp: number; at: string } | null;
  fill: number;
  expiringSoon: number;
  contents: { batchId: number; itemId: number; nameAr: string; nameEn: string; baseUnit: "g" | "ml" | "pcs"; qty: number; expiresOn: string | null; daysLeft: number | null; source: string; receivedAt: string }[];
};

const daysBetween = (from: string, to: string) => Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000);

/** Locations of a site with readings, alerts, fill estimate and contents (batches by expiry). */
export async function fridgesView(branchId: number): Promise<FridgeCard[]> {
  const locs = await db.select().from(storageLocations).where(and(eq(storageLocations.branchId, branchId), eq(storageLocations.active, true))).orderBy(asc(storageLocations.sort), asc(storageLocations.id));
  if (!locs.length) return [];
  const [logs, alerts, batches, pars] = await Promise.all([
    db.execute<{ location_id: number; temp: number; created_at: string; out_of_range: boolean; rn: number }>(sql`
      select * from (select location_id, temp::float8 temp, created_at, out_of_range, row_number() over (partition by location_id order by created_at desc) rn
      from temp_logs where branch_id = ${branchId}) x where rn <= 12`),
    db.select().from(tempAlerts).where(and(eq(tempAlerts.branchId, branchId), eq(tempAlerts.status, "open"))),
    db.execute<{ id: number; item_id: number; location_id: number | null; qty: number; expires_on: string | null; source: string; received_at: string; name_ar: string; name_en: string; base_unit: "g" | "ml" | "pcs" }>(sql`
      select b.id, b.item_id, b.location_id, b.qty::float8 qty, b.expires_on::text, b.source, b.received_at, i.name_ar, i.name_en, i.base_unit
      from stock_batches b join stock_items i on i.id = b.item_id where b.branch_id = ${branchId} and b.qty <> 0 order by b.expires_on nulls last, b.received_at`),
    db.execute<{ item_id: number; par: number; qty: number }>(sql`
      select s.item_id, s.par::float8 par, coalesce((select sum(qty) from stock_batches b where b.item_id = s.item_id and b.branch_id = s.branch_id), 0)::float8 qty
      from stock_item_sites s where s.branch_id = ${branchId}`),
  ]);
  const today = ammanDate();
  const parBy = new Map(pars.rows.map((p) => [p.item_id, Number(p.par)]));
  return locs.map((l) => {
    const cold = l.tempMin !== null || l.tempMax !== null;
    const history = logs.rows
      .filter((x) => x.location_id === l.id)
      .sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at))
      .map((x) => ({ temp: Number(x.temp), at: new Date(x.created_at).toISOString(), outOfRange: x.out_of_range }));
    const last = history.at(-1) ?? null;
    const missingReading = cold && (!last || Date.now() - +new Date(last.at) > MISSING_READING_HOURS * 3600_000);
    const alert = alerts.find((a) => a.locationId === l.id) ?? null;
    const contents = batches.rows
      .filter((b) => b.location_id === l.id)
      .map((b) => ({
        batchId: b.id,
        itemId: b.item_id,
        nameAr: b.name_ar,
        nameEn: b.name_en,
        baseUnit: b.base_unit,
        qty: round4(Number(b.qty)),
        expiresOn: b.expires_on,
        daysLeft: b.expires_on ? daysBetween(today, b.expires_on) : null,
        source: b.source,
        receivedAt: new Date(b.received_at).toISOString(),
      }));
    // Fill estimate: average of on-hand vs a "full" level of 2x par, over the items kept here.
    const itemIds = [...new Set(contents.map((c) => c.itemId))];
    const ratios = itemIds.map((id) => {
      const par = parBy.get(id) ?? 0;
      const qty = contents.filter((c) => c.itemId === id).reduce((s, c) => s + c.qty, 0);
      return par > 0 ? Math.min(1, Math.max(0, qty) / (par * 2)) : 0.5;
    });
    const fill = ratios.length ? ratios.reduce((s, r) => s + r, 0) / ratios.length : 0;
    return {
      id: l.id,
      nameAr: l.nameAr,
      nameEn: l.nameEn,
      type: l.type,
      tempMin: l.tempMin,
      tempMax: l.tempMax,
      cold,
      last,
      history,
      state: !cold ? "none" : alert ? "alert" : missingReading ? "missing" : "ok",
      missingReading,
      alert: alert ? { id: alert.id, temp: alert.temp, at: alert.createdAt.toISOString() } : null,
      fill,
      expiringSoon: contents.filter((c) => c.daysLeft !== null && c.daysLeft <= 1 && c.qty > 0).length,
      contents,
    };
  });
}

/** Temperature log history of a site (newest first). */
export async function tempHistory(branchId: number, limit = 40) {
  const rows = await db.execute<{ id: number; temp: number; out_of_range: boolean; created_at: string; name_ar: string; name_en: string; staff: string | null; t_min: number | null; t_max: number | null }>(sql`
    select t.id, t.temp::float8 temp, t.out_of_range, t.created_at, l.name_ar, l.name_en, s.name staff, l.temp_min::float8 t_min, l.temp_max::float8 t_max
    from temp_logs t join storage_locations l on l.id = t.location_id left join staff s on s.id = t.staff_id
    where t.branch_id = ${branchId} order by t.created_at desc limit ${limit}`);
  return rows.rows.map((r) => ({ id: r.id, temp: Number(r.temp), outOfRange: r.out_of_range, at: new Date(r.created_at).toISOString(), nameAr: r.name_ar, nameEn: r.name_en, staff: r.staff, min: r.t_min, max: r.t_max }));
}

// --- alerts -------------------------------------------------------------------------------------

export type StockAlerts = {
  underPar: { itemId: number; nameAr: string; nameEn: string; onHand: number; par: number; baseUnit: string; branchAr?: string }[];
  out: { itemId: number; nameAr: string; nameEn: string; onHand: number; baseUnit: string; branchAr?: string; branchEn?: string }[];
  hiddenProducts: { productId: number; nameAr: string; nameEn: string; branchId: number; branchAr: string; branchEn: string }[];
  expiring: { batchId: number; itemId: number; nameAr: string; nameEn: string; qty: number; baseUnit: string; expiresOn: string; expired: boolean; locationAr: string | null; locationEn: string | null; branchAr: string; branchEn: string }[];
  temps: { alertId: number; locationId: number; nameAr: string; nameEn: string; temp: number; since: string; branchAr: string; branchEn: string; min: number | null; max: number | null }[];
  missingReadings: { locationId: number; nameAr: string; nameEn: string; lastAt: string | null; branchAr: string; branchEn: string }[];
  transfersWaiting: { id: number; fromAr: string; fromEn: string; toAr: string; toEn: string; sentAt: string; lines: number }[];
  /** counted in by staff, waiting for the branch manager to confirm */
  receiptsToConfirm: { id: number; fromAr: string; fromEn: string; toAr: string; toEn: string; receivedAt: string; short: number }[];
  countsWaiting: { id: number; locationAr: string; locationEn: string; branchAr: string; branchEn: string; varianceFils: number; submittedAt: string; staff: string | null }[];
  total: number;
};

/** Everything that needs attention (dashboard + inventory screens). */
export async function stockAlerts(branchId: number | null): Promise<StockAlerts> {
  // The owner's list covers the bakery too.
  const ids = branchId !== null ? [branchId] : (await inventorySites()).map((s) => s.id);
  // Under par / out are judged per site (an all-branch total would hide a branch that ran out).
  const perSite = await Promise.all(
    ids.map(async (id) => {
      const [b] = await db.select({ nameAr: branches.nameAr, nameEn: branches.nameEn }).from(branches).where(eq(branches.id, id));
      return (await inventoryItems(id)).map((r) => ({ ...r, branchAr: b?.nameAr ?? "", branchEn: b?.nameEn ?? "" }));
    }),
  );
  const items = perSite.flat();
  const today = ammanDate();
  const in2 = addDays(today, 2);
  const [hidden, expiring, temps, missing, transfers, counts, toConfirm] = await Promise.all([
    db
      .select({ productId: productStockOut.productId, nameAr: products.nameAr, nameEn: products.nameEn, branchId: productStockOut.branchId, branchAr: branches.nameAr, branchEn: branches.nameEn })
      .from(productStockOut)
      .innerJoin(products, eq(products.id, productStockOut.productId))
      .innerJoin(branches, eq(branches.id, productStockOut.branchId))
      .where(inScope("product_stock_out.branch_id", ids)),
    db.execute<{ id: number; item_id: number; name_ar: string; name_en: string; qty: number; base_unit: string; expires_on: string; loc_ar: string | null; loc_en: string | null; branch_ar: string; branch_en: string }>(sql`
      select b.id, b.item_id, i.name_ar, i.name_en, b.qty::float8 qty, i.base_unit, b.expires_on::text, l.name_ar loc_ar, l.name_en loc_en, br.name_ar branch_ar, br.name_en branch_en
      from stock_batches b join stock_items i on i.id = b.item_id left join storage_locations l on l.id = b.location_id join branches br on br.id = b.branch_id
      where ${inScope("b.branch_id", ids)} and b.qty > 0 and b.expires_on is not null and b.expires_on <= ${in2}::date order by b.expires_on, i.name_ar limit 60`),
    db.execute<{ id: number; location_id: number; name_ar: string; name_en: string; temp: number; created_at: string; branch_ar: string; branch_en: string; t_min: number | null; t_max: number | null }>(sql`
      select a.id, a.location_id, l.name_ar, l.name_en, a.temp::float8 temp, a.created_at, br.name_ar branch_ar, br.name_en branch_en, l.temp_min::float8 t_min, l.temp_max::float8 t_max
      from temp_alerts a join storage_locations l on l.id = a.location_id join branches br on br.id = a.branch_id
      where a.status = 'open' and ${inScope("a.branch_id", ids)} order by a.created_at`),
    db.execute<{ id: number; name_ar: string; name_en: string; last_at: string | null; branch_ar: string; branch_en: string }>(sql`
      select l.id, l.name_ar, l.name_en, (select max(created_at) from temp_logs t where t.location_id = l.id) last_at, br.name_ar branch_ar, br.name_en branch_en
      from storage_locations l join branches br on br.id = l.branch_id
      where l.active and (l.temp_min is not null or l.temp_max is not null) and ${inScope("l.branch_id", ids)}`),
    listTransfers({ branchId, status: "sent", direction: branchId === null ? "any" : "in" }),
    listCounts({ branchId, status: "submitted" }),
    receiptsToConfirm(branchId),
  ]);
  const cutoff = Date.now() - MISSING_READING_HOURS * 3600_000;
  const out: StockAlerts = {
    underPar: items.filter((r) => r.track && r.level === "low").map((r) => ({ itemId: r.itemId, nameAr: r.nameAr, nameEn: r.nameEn, onHand: r.onHand, par: r.par, baseUnit: r.baseUnit, branchAr: r.branchAr, branchEn: r.branchEn })),
    out: items.filter((r) => r.track && r.level === "out").map((r) => ({ itemId: r.itemId, nameAr: r.nameAr, nameEn: r.nameEn, onHand: r.onHand, baseUnit: r.baseUnit, branchAr: r.branchAr, branchEn: r.branchEn })),
    hiddenProducts: hidden,
    expiring: expiring.rows.map((b) => ({ batchId: b.id, itemId: b.item_id, nameAr: b.name_ar, nameEn: b.name_en, qty: round4(Number(b.qty)), baseUnit: b.base_unit, expiresOn: b.expires_on, expired: b.expires_on < today, locationAr: b.loc_ar, locationEn: b.loc_en, branchAr: b.branch_ar, branchEn: b.branch_en })),
    temps: temps.rows.map((t) => ({ alertId: t.id, locationId: t.location_id, nameAr: t.name_ar, nameEn: t.name_en, temp: Number(t.temp), since: new Date(t.created_at).toISOString(), branchAr: t.branch_ar, branchEn: t.branch_en, min: t.t_min, max: t.t_max })),
    missingReadings: missing.rows
      .filter((m) => !m.last_at || +new Date(m.last_at) < cutoff)
      .map((m) => ({ locationId: m.id, nameAr: m.name_ar, nameEn: m.name_en, lastAt: m.last_at ? new Date(m.last_at).toISOString() : null, branchAr: m.branch_ar, branchEn: m.branch_en })),
    transfersWaiting: transfers.map((t) => ({ id: t.id, fromAr: t.from.nameAr, fromEn: t.from.nameEn, toAr: t.to.nameAr, toEn: t.to.nameEn, sentAt: t.sentAt.toISOString(), lines: t.lines.length })),
    receiptsToConfirm: toConfirm.map((t) => ({ id: t.id, fromAr: t.from.nameAr, fromEn: t.from.nameEn, toAr: t.to.nameAr, toEn: t.to.nameEn, receivedAt: (t.receivedAt ?? t.sentAt).toISOString(), short: t.lines.filter((l) => l.qtyReceived !== null && Math.abs(Number(l.qtyReceived) - Number(l.qtySent)) > 1e-6).length })),
    countsWaiting: counts.map((c) => ({ id: c.id, locationAr: c.location.nameAr, locationEn: c.location.nameEn, branchAr: c.branch.nameAr, branchEn: c.branch.nameEn, varianceFils: c.varianceFils, submittedAt: c.submittedAt.toISOString(), staff: c.staff?.name ?? null })),
    total: 0,
  };
  out.total = out.underPar.length + out.out.length + out.expiring.length + out.temps.length + out.missingReadings.length + out.transfersWaiting.length + out.receiptsToConfirm.length + out.countsWaiting.length;
  return out;
}

/** Sites for inventory screens: stores first, then the kitchen(s). */
export async function inventorySites() {
  const rows = await db.select().from(branches).where(eq(branches.active, true)).orderBy(asc(branches.sort), asc(branches.id));
  return [...rows.filter((b) => b.kind === "store"), ...rows.filter((b) => b.kind === "kitchen")];
}



export type CountBranchSummary = {
  branchId: number;
  nameAr: string;
  nameEn: string;
  counts: number;
  pending: number;
  approved: number;
  rejected: number;
  /** sum of count variances (counted - expected, at cost) of counts not rejected */
  varianceFils: number;
  /** lines counted and lines that matched the system, for an accuracy % */
  lines: number;
  matched: number;
  lastAt: string | null;
};

/** Owner's view of how counts went at each site over the last `days` days. */
export async function countSummaryByBranch(days = 30): Promise<CountBranchSummary[]> {
  const res = await db.execute<{ branch_id: number; name_ar: string; name_en: string; counts: number; pending: number; approved: number; rejected: number; variance: number; lines: number; matched: number; last_at: string | null }>(sql`
    with lc as (
      select count_id, count(*)::int as n, count(*) filter (where abs(counted_qty - expected_qty) < 0.0001)::int as ok
      from stock_count_lines group by count_id)
    select c.branch_id, b.name_ar, b.name_en,
      count(*)::int as counts,
      count(*) filter (where c.status = 'submitted')::int as pending,
      count(*) filter (where c.status = 'approved')::int as approved,
      count(*) filter (where c.status = 'rejected')::int as rejected,
      coalesce(sum(c.variance_fils) filter (where c.status <> 'rejected'), 0)::int as variance,
      coalesce(sum(lc.n) filter (where c.status <> 'rejected'), 0)::int as lines,
      coalesce(sum(lc.ok) filter (where c.status <> 'rejected'), 0)::int as matched,
      max(c.submitted_at) as last_at
    from stock_counts c
    join branches b on b.id = c.branch_id
    left join lc on lc.count_id = c.id
    where c.submitted_at > now() - make_interval(days => ${days})
    group by c.branch_id, b.name_ar, b.name_en, b.id
    order by b.id`);
  return res.rows.map((r) => ({
    branchId: r.branch_id,
    nameAr: r.name_ar,
    nameEn: r.name_en,
    counts: r.counts,
    pending: r.pending,
    approved: r.approved,
    rejected: r.rejected,
    varianceFils: r.variance,
    lines: r.lines,
    matched: r.matched,
    lastAt: r.last_at ? new Date(r.last_at).toISOString() : null,
  }));
}

export type BakeryStockRow = { itemId: number; nameAr: string; nameEn: string; category: string; baseUnit: "g" | "ml" | "pcs"; onHand: number; par: number; level: StockLevel; made: boolean };

/** The central bakery's stock: what it makes first, then by category and name. */
export async function bakeryStock(): Promise<{ bakery: { id: number; nameAr: string; nameEn: string } | null; rows: BakeryStockRow[] }> {
  const [bakery] = await db.select({ id: branches.id, nameAr: branches.nameAr, nameEn: branches.nameEn }).from(branches).where(and(eq(branches.kind, "kitchen"), eq(branches.active, true))).limit(1);
  if (!bakery) return { bakery: null, rows: [] };
  const rows = (await inventoryItems(bakery.id))
    .filter((r) => r.track)
    .map((r) => ({ itemId: r.itemId, nameAr: r.nameAr, nameEn: r.nameEn, category: r.category, baseUnit: r.baseUnit, onHand: r.onHand, par: r.par, level: r.level, made: r.isPrepared }))
    .sort((a, b) => Number(b.made) - Number(a.made) || a.category.localeCompare(b.category) || a.nameAr.localeCompare(b.nameAr, "ar"));
  return { bakery, rows };
}
