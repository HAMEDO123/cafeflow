import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { BUSINESS_DAY_START_HOUR, TIME_ZONE } from "./time";

/**
 * Stock side of the printable day report: what happened in the branch during one business day
 * (04:00 -> 03:59 Amman): counts, deliveries in, transfers out, supplier receipts, waste and
 * fridge temperature alerts.
 */
export type DayStock = {
  counts: { id: number; location: string; locationEn: string; staff: string | null; status: "submitted" | "approved" | "rejected"; lines: number; off: number; varianceFils: number; at: string }[];
  received: { id: number; from: string; fromEn: string; staff: string | null; lines: number; short: number; at: string }[];
  sent: { id: number; to: string; toEn: string; staff: string | null; lines: number; status: "sent" | "received" | "cancelled"; at: string }[];
  receipts: { id: number; supplier: string | null; invoiceNo: string | null; lines: number; totalFils: number; at: string }[];
  waste: { item: string; itemEn: string; unit: "g" | "ml" | "pcs"; qty: number; reason: "expired" | "damaged" | "spilled" | "other" | "voided" | null; valueFils: number; staff: string | null }[];
  tempAlerts: { location: string; locationEn: string; temp: number; status: string; at: string }[];
};

export async function dayStock(branchId: number | null, date: string): Promise<DayStock> {
  const start = sql`((${date}::date + make_interval(hours => ${BUSINESS_DAY_START_HOUR})) at time zone ${TIME_ZONE})`;
  const inDay = (col: SQL) => sql`${col} >= ${start} and ${col} < ${start} + interval '1 day'`;
  const branch = (col: SQL) => (branchId === null ? sql`true` : sql`${col} = ${branchId}`);
  const rows = async <T>(q: SQL) => (await db.execute(q)).rows as T[];

  const [counts, received, sent, receipts, waste, tempAlerts] = await Promise.all([
    rows<DayStock["counts"][number]>(sql`
      select c.id, l.name_ar as location, l.name_en as "locationEn", s.name as staff, c.status,
             count(cl.id)::int as lines, count(cl.id) filter (where cl.counted_qty <> cl.expected_qty)::int as off,
             c.variance_fils as "varianceFils", c.submitted_at as at
      from stock_counts c join storage_locations l on l.id = c.location_id
      left join staff s on s.id = c.staff_id left join stock_count_lines cl on cl.count_id = c.id
      where ${inDay(sql`c.submitted_at`)} and ${branch(sql`c.branch_id`)}
      group by c.id, l.name_ar, l.name_en, s.name order by c.submitted_at`),
    rows<DayStock["received"][number]>(sql`
      select t.id, b.name_ar as "from", b.name_en as "fromEn", s.name as staff, count(tl.id)::int as lines,
             count(tl.id) filter (where tl.qty_received < tl.qty_sent)::int as short, t.received_at as at
      from stock_transfers t join branches b on b.id = t.from_branch_id
      left join staff s on s.id = t.received_by left join stock_transfer_lines tl on tl.transfer_id = t.id
      where t.status = 'received' and ${inDay(sql`t.received_at`)} and ${branch(sql`t.to_branch_id`)}
      group by t.id, b.name_ar, b.name_en, s.name order by t.received_at`),
    rows<DayStock["sent"][number]>(sql`
      select t.id, b.name_ar as "to", b.name_en as "toEn", s.name as staff, count(tl.id)::int as lines, t.status, t.sent_at as at
      from stock_transfers t join branches b on b.id = t.to_branch_id
      left join staff s on s.id = t.sent_by left join stock_transfer_lines tl on tl.transfer_id = t.id
      where ${inDay(sql`t.sent_at`)} and ${branch(sql`t.from_branch_id`)}
      group by t.id, b.name_ar, b.name_en, s.name order by t.sent_at`),
    rows<DayStock["receipts"][number]>(sql`
      select r.id, sp.name as supplier, r.invoice_no as "invoiceNo", count(rl.id)::int as lines, r.total as "totalFils", r.created_at as at
      from stock_receipts r left join suppliers sp on sp.id = r.supplier_id left join stock_receipt_lines rl on rl.receipt_id = r.id
      where ${inDay(sql`r.created_at`)} and ${branch(sql`r.branch_id`)}
      group by r.id, sp.name order by r.created_at`),
    rows<DayStock["waste"][number]>(sql`
      select i.name_ar as item, i.name_en as "itemEn", i.base_unit as unit, sum(-m.qty)::float8 as qty, m.reason,
             round(sum(-m.qty * m.unit_cost_mf) / 1000)::int as "valueFils", min(s.name) as staff
      from stock_movements m join stock_items i on i.id = m.item_id left join staff s on s.id = m.staff_id
      where m.type = 'waste' and ${inDay(sql`m.created_at`)} and ${branch(sql`m.branch_id`)}
      group by i.id, i.name_ar, i.name_en, i.base_unit, m.reason order by "valueFils" desc`),
    rows<DayStock["tempAlerts"][number]>(sql`
      select l.name_ar as location, l.name_en as "locationEn", a.temp::float8 as temp, a.status, a.created_at as at
      from temp_alerts a join storage_locations l on l.id = a.location_id
      where ${inDay(sql`a.created_at`)} and ${branch(sql`a.branch_id`)} order by a.created_at`),
  ]);
  return { counts, received, sent, receipts, waste, tempAlerts };
}
