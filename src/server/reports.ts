import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import type { DeliveryApp, PaymentMethod } from "@/db/schema";
import { getSettings } from "./settings";
import { BUSINESS_DAY_START_HOUR, businessDate, TIME_ZONE } from "./time";

/**
 * Sales reports over business dates (Asia/Amman, day starts 04:00).
 * Sales figures count non-cancelled orders; item figures count non-void items.
 * Money in/out (byMethod) comes from payments and refunds made on those dates.
 */
export type SalesReport = {
  from: string;
  to: string;
  branchId: number | null;
  summary: {
    orders: number;
    subtotal: number;
    discount: number;
    /** sum of order totals (tax included) */
    sales: number;
    tax: number;
    /** sales - tax */
    netOfTax: number;
    collected: number;
    refunded: number;
    averageOrder: number;
  };
  /** `tips`: what guests added on top when paying from the phone (not sales). */
  byMethod: { method: PaymentMethod; payments: number; amount: number; refunded: number; tips: number }[];
  bySource: { source: "qr" | "pos"; orders: number; sales: number }[];
  /** Drive-thru orders (already inside bySource). */
  drive: { orders: number; sales: number };
  /**
   * Delivery-app orders (already inside bySource), per app: what they sold, the app's share at its
   * commission in Settings, and what the café keeps. Apps that are on, or that had orders.
   */
  byApp: { app: DeliveryApp; orders: number; sales: number; commissionPct: number; commission: number; net: number }[];
  byCategory: { categoryId: number | null; nameAr: string; nameEn: string; qty: number; sales: number }[];
  topItems: { productId: number | null; nameAr: string; nameEn: string; qty: number; sales: number }[];
  /** 24 rows, hour 0-23 in Amman time */
  byHour: { hour: number; orders: number; sales: number }[];
};

export type ReportInput = { branchId: number | null; from?: string; to?: string; topLimit?: number };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Orders that count: accepted ones (a QR order nobody accepted yet is not a sale). */
const scopeOf = (from: string, to: string, branch: SQL) => sql`o.business_date between ${from}::date and ${to}::date and o.status not in ('cancelled', 'pending') and ${branch}`;
/** What an order brought in: its total, less anything handed back on a finished one. */
const NET = sql.raw("case when o.status = 'closed' then greatest(0, least(o.total, o.paid_total - o.refunded_total)) else o.total end");
/** Orders with nothing left on them, or fully handed back, aren't counted in "orders" or the average. */
const COUNTED = sql.raw("o.subtotal > 0 and not (o.status = 'closed' and o.paid_total > 0 and o.refunded_total >= o.paid_total)");
/** Business days (04:00 -> 04:00 Amman) in which money moved. */
const madeBetween = (col: SQL, from: string, to: string) =>
  sql`${col} >= ((${from}::date + make_interval(hours => ${BUSINESS_DAY_START_HOUR})) at time zone ${TIME_ZONE}) and ${col} < ((${to}::date + 1 + make_interval(hours => ${BUSINESS_DAY_START_HOUR})) at time zone ${TIME_ZONE})`;

export async function salesReport(input: ReportInput): Promise<SalesReport> {
  const today = businessDate();
  const from = input.from && DATE_RE.test(input.from) ? input.from : today;
  const to = input.to && DATE_RE.test(input.to) ? input.to : from;
  const branch: SQL = input.branchId === null ? sql`true` : sql`o.branch_id = ${input.branchId}`;
  const orderScope = scopeOf(from, to, branch);
  const rows = async <T>(q: SQL) => (await db.execute(q)).rows as T[];

  const [summary] = await rows<{ orders: number; subtotal: number; discount: number; sales: number; tax: number }>(sql`
    select count(*) filter (where ${COUNTED})::int as orders, coalesce(sum(o.subtotal),0)::float8 as subtotal,
           coalesce(sum(o.discount),0)::float8 as discount, coalesce(sum(${NET}),0)::float8 as sales,
           coalesce(sum(case when o.total > 0 then round(o.tax::numeric * ${NET} / o.total) else 0 end),0)::float8 as tax
    from orders o where ${orderScope}`);

  const byMethod = await rows<{ method: PaymentMethod; payments: number; amount: number; refunded: number; tips: number }>(sql`
    with p as (
      select p.method, count(*)::int as payments, sum(p.amount)::float8 as amount, sum(p.tip)::float8 as tips
      from payments p join orders o on o.id = p.order_id
      where ${madeBetween(sql`p.created_at`, from, to)} and ${branch}
      group by p.method),
    r as (
      select p.method, sum(r.amount)::float8 as refunded
      from refunds r join payments p on p.id = r.payment_id join orders o on o.id = r.order_id
      where ${madeBetween(sql`r.created_at`, from, to)} and ${branch}
      group by p.method)
    select m.method, coalesce(p.payments,0)::int as payments, coalesce(p.amount,0)::float8 as amount,
           coalesce(r.refunded,0)::float8 as refunded, coalesce(p.tips,0)::float8 as tips
    from (values (1, 'cash'::payment_method),(2, 'card'::payment_method),(3, 'cliq'::payment_method),(4, 'online'::payment_method),(5, 'app'::payment_method)) as m(ord, method)
    left join p on p.method = m.method left join r on r.method = m.method
    order by m.ord`);

  const bySource = await rows<{ source: "qr" | "pos"; orders: number; sales: number }>(sql`
    select o.source, count(*) filter (where ${COUNTED})::int as orders, coalesce(sum(${NET}),0)::float8 as sales
    from orders o where ${orderScope} group by o.source order by o.source`);

  const [drive] = await rows<{ orders: number; sales: number }>(sql`
    select count(*) filter (where ${COUNTED})::int as orders, coalesce(sum(${NET}),0)::float8 as sales
    from orders o where ${orderScope} and o.type = 'drive_thru'`);

  const appRows = await rows<{ app: DeliveryApp; orders: number; sales: number }>(sql`
    select o.delivery_app as app, count(*) filter (where ${COUNTED})::int as orders, coalesce(sum(${NET}),0)::float8 as sales
    from orders o where ${orderScope} and o.type = 'delivery' and o.delivery_app is not null group by o.delivery_app`);
  const apps = (await getSettings()).deliveryApps;
  const byApp = (Object.keys(apps) as DeliveryApp[])
    .map((app) => {
      const r = appRows.find((x) => x.app === app) ?? { orders: 0, sales: 0 };
      const commissionPct = apps[app].commissionPct;
      const commission = Math.round((r.sales * commissionPct) / 100);
      return { app, orders: r.orders, sales: r.sales, commissionPct, commission, net: r.sales - commission };
    })
    .filter((a) => apps[a.app].enabled || a.orders > 0);

  const byCategory = await rows<SalesReport["byCategory"][number]>(sql`
    select c.id as "categoryId", coalesce(c.name_ar, '—') as "nameAr", coalesce(c.name_en, 'Unknown') as "nameEn",
           sum(i.qty)::int as qty, sum(i.total)::float8 as sales
    from order_items i join orders o on o.id = i.order_id
    left join products p on p.id = i.product_id left join categories c on c.id = p.category_id
    where ${orderScope} and i.status <> 'void'
    group by c.id, c.name_ar, c.name_en order by sales desc`);

  const topItems = await rows<SalesReport["topItems"][number]>(sql`
    select i.product_id as "productId", min(i.name_ar) as "nameAr", min(i.name_en) as "nameEn",
           sum(i.qty)::int as qty, sum(i.total)::float8 as sales
    from order_items i join orders o on o.id = i.order_id
    where ${orderScope} and i.status <> 'void'
    -- a deleted product keeps its own line (its name is on the order)
    group by i.product_id, case when i.product_id is null then i.name_ar end order by qty desc, sales desc limit ${input.topLimit ?? 10}`);

  const hours = await rows<{ hour: number; orders: number; sales: number }>(sql`
    select extract(hour from o.created_at at time zone ${TIME_ZONE})::int as hour,
           count(*) filter (where ${COUNTED})::int as orders, coalesce(sum(${NET}),0)::float8 as sales
    from orders o where ${orderScope} group by 1`);
  const byHour = Array.from({ length: 24 }, (_, hour) => hours.find((h) => h.hour === hour) ?? { hour, orders: 0, sales: 0 });

  const collected = byMethod.reduce((s, m) => s + m.amount, 0);
  const refunded = byMethod.reduce((s, m) => s + m.refunded, 0);
  // Sum of per-order tax (matches receipts); differs from extractTax(sales) only by rounding.
  const tax = summary.tax;
  return {
    from,
    to,
    branchId: input.branchId,
    summary: {
      ...summary,
      tax,
      netOfTax: summary.sales - tax,
      collected,
      refunded,
      averageOrder: summary.orders ? Math.round(summary.sales / summary.orders) : 0,
    },
    byMethod,
    bySource,
    drive,
    byApp,
    byCategory,
    topItems,
    byHour,
  };
}

export type SalesBreakdown = {
  byDay: { date: string; orders: number; sales: number }[];
  /** Only filled for "all branches". */
  byBranch: { branchId: number; nameAr: string; nameEn: string; orders: number; sales: number }[];
  /** Money each cashier took, less what they handed back, on those days (same as their shifts). */
  byCashier: { staffId: number | null; name: string | null; /** Taken at the drive-thru window (its own drawer). */ drive: boolean; payments: number; amount: number }[];
  /** Accepted items taken off orders without a refund, and orders cancelled after acceptance. */
  voids: { staffId: number | null; name: string | null; n: number; amount: number }[];
};

/** Extra cuts for the reports page: sales per day, per branch and per cashier for a date range. */
export async function salesBreakdown(input: { branchId: number | null; from: string; to: string }): Promise<SalesBreakdown> {
  const { from, to } = input;
  const branch: SQL = input.branchId === null ? sql`true` : sql`o.branch_id = ${input.branchId}`;
  const orderScope = scopeOf(from, to, branch);
  const rows = async <T>(q: SQL) => (await db.execute(q)).rows as T[];

  const [byDay, byBranch, byCashier, voids] = await Promise.all([
    rows<SalesBreakdown["byDay"][number]>(sql`
      select to_char(d, 'YYYY-MM-DD') as date, coalesce(x.orders,0)::int as orders, coalesce(x.sales,0)::float8 as sales
      from generate_series(${from}::date, ${to}::date, interval '1 day') d
      left join (select o.business_date, count(*) filter (where ${COUNTED})::int as orders, sum(${NET})::float8 as sales
                 from orders o where ${orderScope} group by o.business_date) x on x.business_date = d::date
      order by d`),
    input.branchId !== null
      ? Promise.resolve([])
      : rows<SalesBreakdown["byBranch"][number]>(sql`
      select b.id as "branchId", b.name_ar as "nameAr", b.name_en as "nameEn",
             count(o.id) filter (where ${COUNTED})::int as orders, coalesce(sum(${NET}),0)::float8 as sales
      from branches b join orders o on o.branch_id = b.id and ${orderScope}
      group by b.id, b.name_ar, b.name_en order by sales desc`),
    rows<SalesBreakdown["byCashier"][number]>(sql`
      with p as (
        select p.staff_id, coalesce(sh.kind = 'drive', false) as drive, count(*)::int as payments, sum(p.amount)::float8 as amount
        from payments p join orders o on o.id = p.order_id left join shifts sh on sh.id = p.shift_id
        where ${madeBetween(sql`p.created_at`, from, to)} and ${branch} and p.method <> 'online'
        group by 1, 2),
      r as (
        select r.staff_id, coalesce(sh.kind = 'drive', false) as drive, sum(r.amount)::float8 as refunded
        from refunds r join orders o on o.id = r.order_id left join shifts sh on sh.id = r.shift_id
        where ${madeBetween(sql`r.created_at`, from, to)} and ${branch}
        group by 1, 2)
      select coalesce(p.staff_id, r.staff_id) as "staffId", s.name, coalesce(p.drive, r.drive) as drive, coalesce(p.payments,0)::int as payments, (coalesce(p.amount,0) - coalesce(r.refunded,0))::float8 as amount
      from p full join r on r.staff_id is not distinct from p.staff_id and r.drive = p.drive left join staff s on s.id = coalesce(p.staff_id, r.staff_id)
      order by amount desc`),
    rows<SalesBreakdown["voids"][number]>(sql`
      select a.staff_id as "staffId", s.name, count(*)::int as n, sum(a.amount)::float8 as amount
      from pos_approvals a left join staff s on s.id = a.staff_id
      where a.action = 'void' and ${madeBetween(sql`a.created_at`, from, to)} and ${input.branchId === null ? sql`true` : sql`a.branch_id = ${input.branchId}`}
      group by a.staff_id, s.name order by amount desc`),
  ]);
  return { byDay, byBranch, byCashier, voids };
}
