/**
 * End-to-end API smoke test against the running dev server (npm run dev, port 3410):
 * customer places a QR order -> waiter accepts -> cashier pays (and closes), while two SSE
 * streams (POS staff + the customer's table) must receive the matching events.
 *
 *   npm run smoke            (BASE_URL defaults to http://localhost:3410)
 */
import { createDb } from "../src/db/index";

const BASE = process.env.BASE_URL ?? "http://localhost:3410";

type Json = Record<string, unknown> & { error?: { code: string; message: string } };
type Event = { type: string; [k: string]: unknown };

let failures = 0;
const ok = (msg: string) => console.log(`  ✓ ${msg}`);
const fail = (msg: string) => {
  failures++;
  console.log(`  ✗ ${msg}`);
};
const check = (cond: unknown, msg: string) => (cond ? ok(msg) : fail(msg));

async function call(path: string, opts: { method?: string; body?: unknown; cookie?: string } = {}) {
  const res = await fetch(BASE + path, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    headers: { ...(opts.body !== undefined ? { "content-type": "application/json" } : {}), ...(opts.cookie ? { cookie: opts.cookie } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = (await res.json()) as Json;
  if (!res.ok) throw new Error(`${opts.method ?? "POST"} ${path} -> ${res.status} ${data.error?.code}: ${data.error?.message}`);
  return { data, cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
}

/** Opens an SSE stream and collects events until closed. */
function stream(path: string, cookie?: string) {
  const events: Event[] = [];
  const controller = new AbortController();
  let resolveReady: () => void;
  const ready = new Promise<void>((r) => (resolveReady = r));
  const done = (async () => {
    const res = await fetch(BASE + path, { headers: cookie ? { cookie } : {}, signal: controller.signal });
    if (!res.ok || !res.body) throw new Error(`stream ${path} -> ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf("\n\n")) >= 0) {
        const chunk = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const type = /^event: (.+)$/m.exec(chunk)?.[1];
        const data = /^data: (.+)$/m.exec(chunk)?.[1];
        if (type === "ready") resolveReady!();
        else if (type && data) events.push({ ...JSON.parse(data), type });
      }
    }
  })().catch((err) => {
    if (err.name !== "AbortError") throw err;
  });
  const waitFor = async (pred: (e: Event) => boolean, label: string, timeoutMs = 5000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const hit = events.find(pred);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`timed out waiting for ${label} on ${path}`);
  };
  return { events, ready, waitFor, close: () => controller.abort(), done };
}

async function main() {
  console.log(`Smoke test against ${BASE}`);
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL not set");

  // Test data: a free table and a product with sizes + required options.
  const { db, pool } = createDb(url);
  const free = await db.execute<{ token: string; label: string }>(
    // A table without an open order.
    (await import("drizzle-orm")).sql`
      select t.token, t.label from tables t join branches b on b.id = t.branch_id
      where b.slug = 'midtown' and t.active and not exists (
        select 1 from orders o where o.table_id = t.id and o.status in ('pending','accepted','ready','served'))
      order by t.sort desc limit 1`,
  );
  await pool.end();
  const table = free.rows[0];
  if (!table) throw new Error("No free table (reseed with npm run db:seed)");

  const { data: menu } = await call("/api/menu?branch=midtown");
  type P = { id: number; nameEn: string; sizes: { id: number; price: number; isDefault: boolean }[]; optionGroups: { required: boolean; options: { id: number; price: number; isDefault: boolean }[] }[] };
  const product = (menu.categories as { products: P[] }[]).flatMap((c) => c.products).find((p) => p.nameEn === "Cold Brew")!;
  const size = product.sizes.find((z) => !z.isDefault) ?? product.sizes[0];
  const picked = product.optionGroups.filter((g) => g.required).map((g) => g.options.find((o) => o.isDefault) ?? g.options[0]);
  const unit = size.price + picked.reduce((s, o) => s + o.price, 0);
  ok(`menu loaded: ${(menu.categories as unknown[]).length} categories; using "${product.nameEn}" at ${unit} fils, table ${table.label}`);

  // Staff logins
  const waiter = await call("/api/auth/staff/login", { body: { app: "waiter", name: "ويتر 1", pin: "1357" } });
  const cashier = await call("/api/auth/staff/login", { body: { app: "pos", name: "كاشير 1", pin: "2468" } });
  check(waiter.cookie.includes("cafeflow_waiter=") && cashier.cookie.includes("cafeflow_pos="), "waiter and cashier logged in (session cookies set)");
  try {
    await call("/api/auth/staff/login", { body: { app: "pos", name: "كاشير 1", pin: "0000" } });
    fail("wrong PIN should be refused");
  } catch (err) {
    check(String(err).includes("invalid_login"), "wrong PIN refused");
  }

  // SSE streams
  const pos = stream("/api/stream?app=pos", cashier.cookie);
  const guest = stream(`/api/stream?table=${table.token}`);
  await Promise.all([pos.ready, guest.ready]);
  ok("SSE connected: POS staff stream + table stream");

  // 1. Customer places a QR order (with a tampered price first)
  try {
    await call(`/api/t/${table.token}/order`, { body: { items: [{ productId: product.id, sizeId: size.id, optionIds: picked.map((o) => o.id), qty: 2, expectedUnitPrice: 1 }] } });
    fail("tampered price should be refused");
  } catch (err) {
    check(String(err).includes("price_changed"), "tampered client price refused (price_changed)");
  }
  const { data: placed } = await call(`/api/t/${table.token}/order`, {
    body: { items: [{ productId: product.id, sizeId: size.id, optionIds: picked.map((o) => o.id), qty: 2, expectedUnitPrice: unit, note: "smoke test" }] },
  });
  const orderId = placed.orderId as string;
  check(placed.created === true && placed.round === 1, `QR order #${placed.number} placed`);
  await pos.waitFor((e) => e.type === "order.created" && e.orderId === orderId, "order.created");
  await guest.waitFor((e) => e.type === "order.created" && e.orderId === orderId, "order.created");
  ok("order.created arrived on both streams");

  // 2. Waiter accepts
  const { data: accepted } = await call(`/api/orders/${orderId}/rounds/1/accept`, { cookie: waiter.cookie, method: "POST" });
  check(accepted.status === "accepted" && accepted.total === unit * 2, `waiter accepted; total ${accepted.total} fils (server computed)`);
  await pos.waitFor((e) => e.type === "order.updated" && e.orderId === orderId && e.reason === "round_accepted", "order.updated");
  const guestAccepted = await guest.waitFor((e) => e.type === "order.updated" && e.orderId === orderId, "order.updated");
  check(guestAccepted.status === "accepted" && !("branchId" in guestAccepted), "order.updated arrived on both streams (customer payload sanitized)");

  // 3. Cashier pays (open a shift if needed)
  const { data: current } = await call("/api/shifts", { cookie: cashier.cookie });
  let openedShift = false;
  if (!current.shift) {
    await call("/api/shifts", { cookie: cashier.cookie, body: { openingCash: 50000 } });
    openedShift = true;
    ok("cashier opened a shift");
  }
  const tendered = Math.ceil((unit * 2) / 5000) * 5000;
  const { data: paid } = await call(`/api/orders/${orderId}/pay`, { cookie: cashier.cookie, body: { method: "cash", tendered, close: true } });
  const payment = paid.payment as { amount: number; change: number };
  const paidOrder = paid.order as { paymentStatus: string; status: string };
  check(paidOrder.paymentStatus === "paid" && paidOrder.status === "closed", `paid ${payment.amount} cash, tendered ${tendered}, change ${payment.change}; order closed`);
  await pos.waitFor((e) => e.type === "order.paid" && e.orderId === orderId, "order.paid");
  await guest.waitFor((e) => e.type === "order.paid" && e.orderId === orderId && e.paymentStatus === "paid", "order.paid");
  ok("order.paid arrived on both streams");

  // 4. Table is free again; guest stream saw only its own table
  const { data: view } = await call(`/api/t/${table.token}`);
  check(view.order === null, "table has no open order after closing");
  check(guest.events.every((e) => e.orderId === orderId || e.type === "menu.updated"), "table stream received only this table's events");

  if (openedShift) {
    const { data: s } = await call("/api/shifts", { cookie: cashier.cookie });
    const shift = s.shift as { id: number };
    const summary = s.summary as { expectedCash: number };
    await call(`/api/shifts/${shift.id}/close`, { cookie: cashier.cookie, body: { countedCash: summary.expectedCash } });
    ok(`closed the smoke shift (expected cash ${summary.expectedCash})`);
  }

  pos.close();
  guest.close();
  console.log(failures ? `\nFAILED: ${failures} check(s)` : "\nSmoke test passed.");
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error("\nSmoke test error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
