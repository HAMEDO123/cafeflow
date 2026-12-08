import "server-only";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import type { DeliveryApp, OptionSnapshot, OrderSource, OrderStatus, OrderType, SizeSnapshot } from "@/db/schema";
import type { Actor } from "./actor";
import { forbidden } from "./errors";
import { businessDate } from "./time";

/**
 * The barista's screen: what was sent to be made and isn't made yet, oldest first, in the order it
 * was accepted (src/server/orders.ts markPrepared takes it off).
 *
 * Paid orders stay on it until they are made (a takeaway is paid first). Something nobody ticked is
 * forgotten after a few hours, so a screen that is used again doesn't open on yesterday's leftovers.
 */
const FORGET_HOURS = 3;

export type BarItem = { id: number; nameAr: string; nameEn: string; size: SizeSnapshot | null; options: OptionSnapshot[]; qty: number; note: string | null; categoryId: number | null; image: string | null; preparedAt: string | null; acceptedAt: string };
export type BarOrder = { id: string; number: number; source: OrderSource; type: OrderType; status: OrderStatus; table: string | null; /** drive-thru */ drive: number | null; car: string | null; /** delivery app and its order number */ app: DeliveryApp | null; ref: string | null; /** the name the guest gave */ guest: string | null; note: string | null; items: BarItem[]; /** when its oldest unmade item was sent */ since: string };
export type BarBoard = {
  orders: BarOrder[];
  /** Made in the last while, newest first (to take one back). */
  done: { id: string; number: number; type: OrderType; table: string | null; drive: number | null; app: DeliveryApp | null; ref: string | null; at: string; itemIds: number[]; items: { nameAr: string; nameEn: string; qty: number }[] }[];
  today: { made: number; /** seconds from accepted to made */ average: number | null };
};

export const preparedSchema = z.object({ orderId: z.string().uuid(), itemIds: z.array(z.number().int().positive()).min(1).max(100), done: z.boolean() });

type Row = { order_id: string; number: number; source: OrderSource; type: OrderType; status: OrderStatus; label: string | null; drive_number: number | null; car_info: string | null; delivery_app: DeliveryApp | null; external_ref: string | null; guest_name: string | null; order_note: string | null; id: number; name_ar: string; name_en: string; size: SizeSnapshot | null; options: OptionSnapshot[]; qty: number; note: string | null; category_id: number | null; image: string | null; accepted: Date; prepared_at: Date | null };
const iso = (d: Date | string) => new Date(d).toISOString();

export async function barBoard(actor: Actor): Promise<BarBoard> {
  if (actor.branchId === null) throw forbidden("wrong_branch");
  const branchId = actor.branchId;
  const [open, done, today] = await Promise.all([
    // Every accepted item of an order that still has something to make (so a ticked item stays in view).
    db.execute<Row>(sql`
      with waiting as (
        select distinct i.order_id from order_items i join orders o on o.id = i.order_id
        where o.branch_id = ${branchId} and o.status in ('accepted', 'ready', 'served', 'closed') and i.status = 'accepted' and i.prepared_at is null
          and coalesce(i.accepted_at, i.created_at) > now() - make_interval(hours => ${FORGET_HOURS}))
      select o.id as order_id, o.number, o.source, o.type, o.status, t.label, o.drive_number, o.car_info, o.delivery_app, o.external_ref, o.guest_name, o.note as order_note,
             i.id, i.name_ar, i.name_en, i.size, i.options, i.qty, i.note, p.category_id, p.image, coalesce(i.accepted_at, i.created_at) as accepted, i.prepared_at
      from waiting w join orders o on o.id = w.order_id join order_items i on i.order_id = o.id
      left join tables t on t.id = o.table_id left join products p on p.id = i.product_id
      where i.status = 'accepted' and (i.prepared_at is null or i.prepared_at > now() - interval '30 minutes')
      order by i.id`),
    db.execute<{ id: string; number: number; type: OrderType; label: string | null; drive_number: number | null; delivery_app: DeliveryApp | null; external_ref: string | null; at: Date; item_ids: number[]; items: { nameAr: string; nameEn: string; qty: number }[] }>(sql`
      select o.id, o.number, o.type, t.label, o.drive_number, o.delivery_app, o.external_ref, max(i.prepared_at) as at, array_agg(i.id order by i.id) as item_ids,
             json_agg(json_build_object('nameAr', i.name_ar, 'nameEn', i.name_en, 'qty', i.qty) order by i.id) as items
      from order_items i join orders o on o.id = i.order_id left join tables t on t.id = o.table_id
      where o.branch_id = ${branchId} and i.status = 'accepted' and i.prepared_at > now() - interval '20 minutes' and o.status <> 'cancelled'
        and not exists (select 1 from order_items x where x.order_id = o.id and x.status = 'accepted' and x.prepared_at is null)
      group by o.id, o.number, o.type, t.label, o.drive_number, o.delivery_app, o.external_ref order by at desc limit 8`),
    db.execute<{ made: number; average: number | null }>(sql`
      select count(distinct i.order_id)::int as made, avg(extract(epoch from i.prepared_at - i.accepted_at))::float8 as average
      from order_items i join orders o on o.id = i.order_id
      where o.branch_id = ${branchId} and o.business_date = ${businessDate()}::date and i.status = 'accepted' and i.prepared_at is not null and i.accepted_at is not null`),
  ]);

  const orders = new Map<string, BarOrder>();
  for (const r of open.rows) {
    const o: BarOrder = orders.get(r.order_id) ?? { id: r.order_id, number: r.number, source: r.source, type: r.type, status: r.status, table: r.label, drive: r.drive_number, car: r.car_info, app: r.delivery_app, ref: r.external_ref, guest: r.guest_name, note: r.order_note, items: [], since: "" };
    o.items.push({ id: r.id, nameAr: r.name_ar, nameEn: r.name_en, size: r.size, options: r.options, qty: r.qty, note: r.note, categoryId: r.category_id, image: r.image, preparedAt: r.prepared_at ? iso(r.prepared_at) : null, acceptedAt: iso(r.accepted) });
    orders.set(r.order_id, o);
  }
  const list = [...orders.values()].map((o) => ({ ...o, since: o.items.filter((i) => !i.preparedAt).map((i) => i.acceptedAt).sort()[0] ?? o.items[0].acceptedAt }));
  list.sort((a, b) => a.since.localeCompare(b.since));
  const t = today.rows[0];
  return {
    orders: list,
    done: done.rows.map((d) => ({ id: d.id, number: d.number, type: d.type, table: d.label, drive: d.drive_number, app: d.delivery_app, ref: d.external_ref, at: iso(d.at), itemIds: d.item_ids, items: d.items })),
    today: { made: t?.made ?? 0, average: t?.average ?? null },
  };
}
