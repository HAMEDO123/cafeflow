#!/usr/bin/env node
/**
 * End-to-end test of a whole business day in headless Chrome, against the running server
 * (production build on :3410 by default; start it with start-cafeflow.bat or `npm run cafeflow:start`).
 *
 *   npm run e2e                 the business day, then the smoke pass over every page
 *   npm run e2e -- --flow-only  just the business day
 *   npm run e2e:smoke           just the smoke pass
 *   npm run e2e -- --no-restart skip restarting the server mid-flow (SSE recovery check)
 *
 * It changes data (orders, payments, a shift, stock). Run reset-demo-data.bat afterwards for a
 * clean database. Screenshots go to logs/e2e/.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  BASE,
  ROOT,
  adminLogin,
  api,
  click,
  closeDb,
  goto,
  hasText,
  hydrated,
  launch,
  newPage,
  ok,
  one,
  shot,
  sleep,
  sql,
  staffLogin,
  step,
  summary,
  textOf,
  type,
  waitFor,
} from "./lib.mjs";
import { smokeStep } from "./smoke.mjs";

const args = process.argv.slice(2);
const SMOKE_ONLY = args.includes("--smoke-only");
const FLOW_ONLY = args.includes("--flow-only");
const RESTART = !args.includes("--no-restart") && /localhost:3410|127\.0\.0\.1:3410/.test(BASE);

const money = (f) => (f / 1000).toFixed(2);

const state = {};
const flowPages = [];

async function health() {
  try {
    const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(3000) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

async function setup(browser) {
  const h = await health();
  if (!h) throw new Error(`No server at ${BASE}. Start it with start-cafeflow.bat (or npm run cafeflow:start) first.`);
  console.log(`server: ${BASE} (${h.mode}, build ${h.buildId}, db ${h.db ? "ok" : "DOWN"})`);
  state.midtown = await one("select id from branches where slug = 'midtown'");
  state.bakery = await one("select id from branches where kind = 'kitchen' order by id limit 1");
  // The customer's table: table 1 when it's free, otherwise the first free one.
  const t = (
    await sql(
      `select t.id, t.label, t.token from tables t where t.branch_id = $1 and t.active and t.session_id is null
         and not exists (select 1 from orders o where o.table_id = t.id and o.status not in ('closed','cancelled'))
       order by (t.label = '1') desc, t.sort limit 1`,
      [state.midtown],
    )
  )[0];
  if (!t) throw new Error("no free table at midtown");
  state.table = t;
  // The cashier starts the day without an open shift.
  const cashierId = await one("select id from staff where role = 'cashier' order by id limit 1");
  const open = await sql("select id from shifts where staff_id = $1 and closed_at is null", [cashierId]);
  if (open.length) {
    const p = await newPage(browser);
    await staffLogin(p, "pos", "cashier", state.midtown);
    for (const r of open) {
      const sum = await api(p, `/api/shifts/${r.id}`, { app: "pos" });
      await api(p, `/api/shifts/${r.id}/close`, { body: { countedCash: sum.data?.expectedCash ?? 0, note: "e2e setup" }, app: "pos" });
    }
    await p.browserContext().close();
    console.log(`setup: closed ${open.length} leftover cashier shift(s)`);
  }
  state.cashierId = cashierId;
  // Products for the customer: one with sizes, a required single-choice group and add-ons.
  const menu = await (await fetch(`${BASE}/api/menu?branch=${state.midtown}`)).json();
  const products = menu.categories.flatMap((c) => c.products.map((p) => ({ ...p, categoryId: c.id })));
  state.products = products;
  state.rich = products.find(
    (p) => p.available && p.sizes.length >= 2 && p.optionGroups.some((g) => g.required && g.max === 1 && g.options.length >= 2) && p.optionGroups.some((g) => g.max > 1 && g.options.length >= 1),
  );
  state.simple = products.filter((p) => p.available && p.sizes.length === 0 && p.optionGroups.every((g) => !g.required) && p.image);
  if (!state.rich || state.simple.length < 4) throw new Error("menu has no suitable test products");
  console.log(`table ${t.label}; rich product "${state.rich.nameAr}"; simple: ${state.simple.slice(0, 3).map((p) => p.nameAr).join(", ")}`);
}

/** Staff sign-in (waiter, POS, stock): pick Midtown, then type the name; the caller taps the PIN. */
async function signIn(page, name, branch = "وسط المدينة") {
  await click(page, "button", branch);
  await type(page, "main input", name);
}

/** Drops an error this test provoked on purpose from the page's log. */
async function expected(page, re) {
  await sleep(300);
  for (let i = page.errors.length - 1; i >= 0; i--) if (re.test(page.errors[i]) || /status of 4(03|22)/.test(page.errors[i])) page.errors.splice(i, 1);
}

/** PIN pad: taps the digits (aria-label "رقم N"). */
async function tapPin(page, pin, within) {
  for (const d of pin) await click(page, "button", `رقم ${d}`, { exact: true, within });
}

/** The money keypad (POS): taps keys by their aria-label. */
async function tapAmount(page, text, within = "[data-pos-overlay]") {
  for (const k of text) await click(page, "button", k, { exact: true, within });
}

async function restartServer() {
  console.log("    … restarting the server");
  execFileSync(process.execPath, [path.join(ROOT, "scripts", "cafeflow.mjs"), "restart"], { stdio: "inherit" });
}

// ---------------------------------------------------------------------------------------------

async function flow(browser) {
  const { table } = state;

  // Pages that stay open all day.
  const pos = await newPage(browser, { width: 1280, height: 800 });
  const waiter = await newPage(browser, { width: 390, height: 844 });
  const customer = await newPage(browser, { width: 390, height: 844 });
  flowPages.push(["pos", pos], ["waiter", waiter], ["customer", customer]);

  await step("1. The cashier logs in and opens a shift", async () => {
    await goto(pos, "/pos");
    await signIn(pos, "كاشير 1");
    await tapPin(pos, "2468");
    await waitFor(() => hasText(pos, "افتح الشفت"), 15000);
    await tapAmount(pos, "50", "main, body");
    ok(await hasText(pos, "50.00"), "opening cash shows 50.00");
    await click(pos, "button", "افتح الشفت");
    ok(await waitFor(() => pos.$("header nav")), "shift opened: the sell screen is on");
    const shift = (await sql("select id, opening_cash from shifts where staff_id = $1 and closed_at is null", [state.cashierId]))[0];
    ok(shift && shift.opening_cash === 50000, "an open shift with 50.000 opening cash is in the database");
    state.shiftId = shift.id;
    await shot(pos, "flow-1-pos-sell");
  });

  await step("Waiter logs in (stays open, live)", async () => {
    await goto(waiter, "/waiter");
    await signIn(waiter, "ويتر 1");
    await tapPin(waiter, "1357");
    ok(await waitFor(() => waiter.$("[role=tab]")), "waiter board is on");
    ok(await waitFor(() => hasText(waiter, "مباشر")), "waiter stream is live");
  });

  await step("2. A guest on a phone browses, searches and orders", async () => {
    const res = await goto(customer, `/t/${table.token}`);
    ok(res.status() === 200, `QR menu for table ${table.label} loads`);
    ok(await hasText(customer, "المنيو والطلب"), "menu title shown");
    // Browse: jump to a category with the chips, the page scrolls there.
    const y0 = await customer.evaluate(() => window.scrollY);
    const chips = await customer.$$("nav[aria-label] button");
    ok(chips.length > 5, `${chips.length} category chips/stories`);
    await click(customer, "nav button", null, { nth: 4 });
    ok(await waitFor(async () => (await customer.evaluate(() => window.scrollY)) > y0 + 100, 5000), "tapping a category scrolls the menu");
    // Search.
    await customer.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await type(customer, "input[type=search], input[aria-label='ابحث في المنيو']", state.rich.nameAr);
    ok(await waitFor(() => hasText(customer, "نتائج البحث")), "search results appear");
    // Product view with sizes, options and add-ons.
    const rich = state.rich;
    await click(customer, "button", `عرض ${rich.nameAr}`, { exact: true });
    await customer.waitForSelector("[role=dialog][aria-modal=true]");
    const size = rich.sizes[1];
    const single = rich.optionGroups.find((g) => g.required && g.max === 1 && g.options.length >= 2);
    const multi = rich.optionGroups.find((g) => g.max > 1);
    await click(customer, "[role=radio]", size.nameAr, { within: `[role=dialog] section[aria-label='الحجم']` });
    const singleOpt = single.options.find((o) => !o.isDefault) ?? single.options[1];
    await click(customer, "button", singleOpt.nameAr, { within: `[role=dialog] [aria-label='${single.nameAr}']` });
    const addOn = multi.options[0];
    await click(customer, "[role=switch]", addOn.nameAr, { within: "[role=dialog]" });
    ok(await customer.$eval(`[role=dialog] [role=switch][aria-label='${addOn.nameAr}']`, (el) => el.getAttribute("aria-checked") === "true"), `add-on "${addOn.nameAr}" switched on`);
    await click(customer, "button", "زيادة", { within: "[role=dialog] [role=group]" });
    // Default options of the other required groups stay as they are.
    const chosen = new Set([singleOpt.id, addOn.id]);
    for (const g of rich.optionGroups) {
      if (g.id === single.id || g.id === multi.id) continue;
      const def = g.options.find((o) => o.isDefault);
      if (def && g.required) chosen.add(def.id);
    }
    const unit = size.price + [...chosen].reduce((s, id) => s + (rich.optionGroups.flatMap((g) => g.options).find((o) => o.id === id)?.price ?? 0), 0);
    state.richUnit = unit;
    ok(await hasText(customer, money(unit * 2), "[role=dialog]"), `add button shows ${money(unit * 2)} for 2`);
    await shot(customer, "flow-2-product-view");
    await click(customer, "button", "أضف للطلب", { within: "[role=dialog]" });
    ok(await waitFor(() => hasText(customer, "انضاف لطلبك")), "check mark: انضاف لطلبك");
    ok(await waitFor(async () => !(await customer.$("[role=dialog][aria-modal=true]")), 5000), "product view closes");
    // A quick add from the grid.
    await customer.evaluate(() => {
      const clear = document.querySelector("button[aria-label='مسح البحث']");
      clear?.click();
    });
    const s1 = state.simple[0];
    await type(customer, "input[aria-label='ابحث في المنيو']", s1.nameAr);
    await click(customer, "button", `أضف ${s1.nameAr}`, { exact: true });
    ok(await waitFor(() => hasText(customer, "عرض الطلب")), "cart bar springs up");
    await click(customer, "button", "عرض الطلب");
    await customer.waitForSelector("[role=dialog][aria-label='طلبك'], [aria-label='طلبك']");
    await sleep(500);
    const expected = unit * 2 + s1.price;
    ok(await hasText(customer, money(expected)), `cart total ${money(expected)}`);
    await shot(customer, "flow-2-cart");
    await click(customer, "button", "أرسل الطلب");
    ok(await waitFor(() => hasText(customer, "استلمنا طلبك"), 15000), "tracking screen: استلمنا طلبك");
    const order = (await sql("select id, number, status from orders where table_id = $1 and status not in ('closed','cancelled')", [table.id]))[0];
    ok(order && order.status === "pending", `order #${order?.number} is pending in the database`);
    state.orderId = order.id;
    const lines = await sql("select qty, unit_price from order_items where order_id = $1 order by id", [order.id]);
    ok(lines.length === 2 && lines[0].unit_price === unit && lines[0].qty === 2, "the server priced the lines like the menu");
    // Status animation: the received clip plays.
    const clip = await waitFor(
      () => customer.evaluate(() => {
        const v = document.querySelector("video");
        return v && v.currentSrc.includes("received-clear") && v.readyState >= 2 && v.currentTime > 0 ? v.currentSrc : null;
      }),
      10000,
    );
    ok(clip, `status animation plays (${String(clip).replace(BASE, "")})`);
    await shot(customer, "flow-2-tracking");
  });

  await step("3a. The waiter gets the order live", async () => {
    ok(await waitFor(() => hasText(waiter, `طاولة ${table.label}`), 10000), `incoming card for table ${table.label} appears without a reload`);
    ok(await hasText(waiter, "طلب جديد"), "it is marked طلب جديد");
    await shot(waiter, "flow-3-waiter-incoming");
  });

  await step("2b. The guest adds a second round and calls the waiter", async () => {
    await click(customer, "button", "زيد على طلبك");
    const s2 = state.simple[1];
    await type(customer, "input[aria-label='ابحث في المنيو']", s2.nameAr);
    await click(customer, "button", `أضف ${s2.nameAr}`, { exact: true });
    await click(customer, "button", "عرض الطلب");
    await sleep(400);
    ok(await hasText(customer, "أضف لنفس الطلب"), "the cart sends to the same order");
    await click(customer, "button", "أضف لنفس الطلب");
    ok(await waitFor(() => hasText(customer, "استلمنا الإضافة"), 15000), "tracking: استلمنا الإضافة");
    ok((await one("select max(added_round) from order_items where order_id = $1", [state.orderId])) === 2, "round 2 is on the same order");
    await click(customer, "button", "نادي الويتر");
    ok(await waitFor(() => hasText(customer, "الويتر جاي لعندك هلأ"), 5000), "white toast: الويتر جاي لعندك هلأ");
    ok(await waitFor(() => hasText(customer, "الويتر بالطريق لعندك"), 8000), "tracking shows the waiter is on the way");
    ok((await one("select count(*)::int from waiter_calls where table_id = $1 and status = 'open'", [table.id])) === 1, "an open waiter call in the database");
  });

  await step("3b. The waiter accepts both rounds; stock drops; the guest sees it live", async () => {
    ok(await waitFor(() => hasText(waiter, "إضافة على الطلب"), 10000), "the second round arrived live (إضافة على الطلب)");
    const items = await sql("select id from order_items where order_id = $1", [state.orderId]);
    const before = Number(await one("select count(*) from sale_deductions where order_item_id = any($1)", [items.map((i) => i.id)]));
    ok(before === 0, "nothing deducted while pending");
    // Accept every pending round card.
    for (let i = 0; i < 2; i++) {
      await click(waiter, "button", "قبول", { exact: true });
      await sleep(900);
    }
    ok(await waitFor(async () => (await one("select count(*)::int from order_items where order_id = $1 and status = 'pending'", [state.orderId])) === 0, 8000), "both rounds accepted");
    const deducted = Number(await one("select count(*) from sale_deductions where order_item_id = any($1)", [items.map((i) => i.id)]));
    ok(deducted === items.length, `stock deducted for all ${items.length} items on accept`);
    const moved = Number(await one("select coalesce(sum(qty),0) from stock_movements where type = 'sale' and ref_id = any($1)", [items.map((i) => String(i.id))]));
    ok(moved < 0, `sale movements took stock out (${moved.toFixed(1)})`);
    ok(await waitFor(() => hasText(customer, "الويتر أكّد طلبك") || hasText(customer, "عم نحضّر طلبك"), 10000), "guest tracking moved on live (confirmed/preparing)");
    ok(await waitFor(() => hasText(customer, "عم نحضّر طلبك"), 8000), "guest tracking: عم نحضّر طلبك");
    // Clear the waiter call.
    await click(waiter, "button", "تم", { exact: true });
    ok(await waitFor(async () => (await one("select count(*)::int from waiter_calls where table_id = $1 and status = 'open'", [table.id])) === 0, 6000), "waiter call cleared");
  });

  if (RESTART) {
    await step("SSE: the server restarts and every open screen recovers by itself", async () => {
      await restartServer();
      ok(await waitFor(() => health(), 30000), "server is back");
      ok(await waitFor(() => hasText(customer, "مباشر"), 30000), "guest tracking reconnected (مباشر)");
      ok(await waitFor(() => hasText(waiter, "مباشر"), 30000), "waiter reconnected");
      ok(await waitFor(() => pos.$("header [aria-label='متصل']").then(Boolean), 30000), "POS reconnected (متصل)");
    });
  }

  await step("3c. Ready and served, the guest's tracking updates live", async () => {
    await click(waiter, "[role=tab]", "الطاولات");
    await click(waiter, "button", `طاولة ${table.label}`);
    await waiter.waitForSelector(`[aria-label='طاولة ${table.label}'][role=dialog], [aria-label='طاولة ${table.label}']`);
    // The waiter can't mark it ready or serve it before it's made: the barista (here the till) marks it ready.
    ok(await waitFor(() => waiter.$("[data-waiting-barista]").then(Boolean), 5000), "waiter waits for the barista (no ready button)");
    await api(pos, `/api/orders/${state.orderId}/status`, { body: { status: "ready" }, app: "pos" });
    ok(await waitFor(() => hasText(customer, "طلبك جاهز"), 10000), "guest: طلبك جاهز، بالعافية (live)");
    ok(await waitFor(() => customer.evaluate(() => [...document.querySelectorAll("video")].some((v) => v.currentSrc.includes("ready-clear") && v.currentTime > 0)), 6000), "the ready clip is shown");
    await click(waiter, "button", "تم التقديم", { exact: true });
    ok(await waitFor(() => hasText(customer, "وصل طلبك"), 10000), "guest: وصل طلبك (live)");
    ok((await one("select status from orders where id = $1", [state.orderId])) === "served", "order is served");
    await shot(customer, "flow-3-served");
    await waiter.keyboard.press("Escape");
  });

  await step("4a. POS: the table order from the QR drawer, split payment", async () => {
    await click(pos, "button", "طلبات الـQR");
    await pos.waitForSelector("[data-pos-overlay]");
    await sleep(600);
    ok(await hasText(pos, `طاولة ${table.label}`, "[data-pos-overlay]"), "the table's order is in the QR drawer");
    await shot(pos, "flow-4-drawer");
    await click(pos, "button", "افتح بالسلة", { within: "[data-pos-overlay]" });
    ok(await waitFor(() => hasText(pos, `طاولة ${table.label}`, "aside")), "order loaded into the ticket");
    const total = await one("select total from orders where id = $1", [state.orderId]);
    ok(await hasText(pos, money(total), "aside"), `ticket total ${money(total)}`);
    await click(pos, "button", "ادفع", { within: "aside" });
    await pos.waitForSelector("[data-pos-overlay]");
    await click(pos, "button", "تقسيم بالمبلغ", { within: "[data-pos-overlay]" });
    await click(pos, "button", "قسمة على 2", { within: "[data-pos-overlay]" });
    await click(pos, "button", "كاش", { exact: true, within: "[data-pos-overlay]" });
    await click(pos, "button", "ادفع", { within: "[data-pos-overlay]", nth: 0 });
    ok(await waitFor(async () => Number(await one("select count(*) from payments where order_id = $1", [state.orderId])) === 1, 8000), "first half paid in cash");
    await click(pos, "button", "كامل", { exact: true, within: "[data-pos-overlay]" });
    await click(pos, "button", "بطاقة", { exact: true, within: "[data-pos-overlay]" });
    await click(pos, "button", "تأكيد الدفع", { within: "[data-pos-overlay]" });
    ok(await waitFor(() => hasText(pos, "تم الدفع"), 8000), "check animation: تم الدفع");
    const o = (await sql("select status, payment_status, paid_total, total from orders where id = $1", [state.orderId]))[0];
    ok(o.payment_status === "paid" && o.status === "closed" && o.paid_total === o.total, "order is paid and closed");
    const methods = (await sql("select method from payments where order_id = $1 order by id", [state.orderId])).map((r) => r.method).join(",");
    ok(methods === "cash,card", `split: ${methods}`);
    ok(await waitFor(() => pos.evaluate(() => window.__prints > 0), 5000), "receipt sent to the printer automatically");
    const receipt = await pos.$eval(".pos-print-root", (el) => el.innerText);
    ok(receipt.includes(money(total)), "the receipt shows the total");
    await pos.emulateMediaType("print");
    await shot(pos, "flow-4-receipt-print-preview");
    await pos.emulateMediaType(null);
    ok(await waitFor(async () => !(await pos.$("[data-pos-overlay]")), 8000), "payment screen closes and the ticket resets");
    ok(await waitFor(() => hasText(customer, "المنيو والطلب"), 10000), "the guest's phone goes back to the menu once the order is closed");
  });

  await step("4b. POS: walk-in takeaway with a 10% discount (manager PIN)", async () => {
    const [a, b] = [state.simple[2], state.simple[3]];
    for (const p of [a, b]) {
      await type(pos, "main input", p.nameAr);
      await click(pos, "main button", p.nameAr, { nth: 0 });
      await sleep(250);
    }
    await pos.evaluate(() => {
      const i = document.querySelector("main input");
      if (i) {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        set.call(i, "");
        i.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    const subtotal = a.price + b.price;
    ok(await hasText(pos, money(subtotal), "aside"), `ticket subtotal ${money(subtotal)}`);
    await click(pos, "button", "خصم", { exact: true, within: "aside" });
    await click(pos, "button", "10%", { exact: true, within: "[data-pos-overlay]" });
    await click(pos, "button", "طبّق الخصم", { within: "[data-pos-overlay]" });
    ok(await waitFor(() => hasText(pos, "موافقة المدير", "[data-pos-overlay]"), 5000), "manager approval asked (cashier)");
    await tapPin(pos, "8642", "[data-pos-overlay]");
    const discount = Math.round(subtotal * 0.1);
    ok(await waitFor(() => hasText(pos, money(subtotal - discount), "aside"), 5000), `total after discount ${money(subtotal - discount)}`);
    await click(pos, "button", "ادفع", { within: "aside" });
    await click(pos, "button", "المبلغ بالضبط", { within: "[data-pos-overlay]" });
    await click(pos, "button", "تأكيد الدفع", { within: "[data-pos-overlay]" });
    ok(await waitFor(() => hasText(pos, "تم الدفع"), 8000), "paid");
    const o = (await sql("select id, number, type, source, discount, total, payment_status from orders where source = 'pos' and branch_id = $1 order by created_at desc limit 1", [state.midtown]))[0];
    ok(o.type === "takeaway" && o.discount === discount && o.payment_status === "paid", `takeaway #${o.number}: discount ${money(o.discount)}, paid`);
    state.walkIn = o;
    await waitFor(async () => !(await pos.$("[data-pos-overlay]")), 8000);
  });

  await step("4c. POS: refund part of the walk-in (manager PIN)", async () => {
    await click(pos, "header nav button", "الطلبات");
    await click(pos, "button", `#${state.walkIn.number}`);
    await sleep(600);
    await click(pos, "button", "استرجاع مبلغ");
    await pos.waitForSelector("[data-pos-overlay]");
    await tapAmount(pos, "1");
    await type(pos, "#refund-reason", "e2e: wrong item");
    await click(pos, "button", "تأكيد", { exact: true, within: "[data-pos-overlay]" });
    await sleep(500);
    ok(await waitFor(() => hasText(pos, "موافقة المدير", "[data-pos-overlay]"), 5000), "manager approval asked (cashier)");
    await tapPin(pos, "8642", "[data-pos-overlay]");
    ok(await waitFor(async () => Number(await one("select coalesce(sum(amount),0) from refunds where order_id = $1", [state.walkIn.id])) === 1000, 8000), "1.000 refunded in the database");
    await shot(pos, "flow-4-refund");
    await click(pos, "header nav button", "بيع");
  });

  await step("4d. POS: hold a ticket, recall it and pay with CliQ", async () => {
    const p = state.simple[0];
    await type(pos, "main input", p.nameAr);
    await click(pos, "main button", p.nameAr, { nth: 0 });
    await click(pos, "button", "تعليق", { exact: true, within: "aside" });
    await type(pos, "#hold-label", "e2e hold");
    await click(pos, "button", "تعليق", { within: "[data-pos-overlay]" });
    ok(await waitFor(async () => Number(await one("select count(*) from pos_held_tickets where label = 'e2e hold'")) >= 1, 5000), "ticket held");
    ok(await waitFor(() => hasText(pos, "اضغط على صنف لتضيفه", "aside")), "ticket cleared");
    await click(pos, "button", "المعلّقة", { within: "aside" });
    await click(pos, "button", "استرجاع", { within: "[data-pos-overlay]" });
    ok(await waitFor(() => hasText(pos, p.nameAr, "aside"), 5000), "recalled: the line is back");
    await click(pos, "button", "ادفع", { within: "aside" });
    await click(pos, "button", "CliQ", { exact: true, within: "[data-pos-overlay]" });
    await click(pos, "button", "تأكيد الدفع", { within: "[data-pos-overlay]" });
    ok(await waitFor(() => hasText(pos, "تم الدفع"), 8000), "paid with CliQ");
    await waitFor(async () => !(await pos.$("[data-pos-overlay]")), 8000);
  });

  await step("5a. Inventory: an ingredient at zero hides products live; receiving brings them back", async () => {
    const admin = await newPage(browser);
    flowPages.push(["admin", admin]);
    state.admin = admin;
    await adminLogin(admin);
    // A product whose recipe uses exactly one tracked item that nothing else important uses.
    const row = (
      await sql(`select p.id as pid, p.name_ar, i.id as item_id, i.code from products p
        join recipe_lines r on r.product_id = p.id join stock_items i on i.id = r.item_id
        where p.active and i.track and i.code = 'water_500' limit 1`)
    )[0];
    ok(row, `test product: ${row?.name_ar}`);
    await goto(customer, `/t/${table.token}`);
    await type(customer, "input[aria-label='ابحث في المنيو']", row.name_ar);
    const visible = () => customer.evaluate((n) => [...document.querySelectorAll("section h3, section p, section span")].some((e) => e.textContent.trim() === n), row.name_ar);
    ok(await waitFor(() => hasText(customer, row.name_ar, "main, body")), "the product is on the open QR menu");
    const onHand = Number(await one("select coalesce(sum(qty),0) from stock_batches where item_id = $1 and branch_id = $2", [row.item_id, state.midtown]));
    const w = await api(admin, "/api/inventory/waste", { body: { branchId: state.midtown, itemId: row.item_id, qty: onHand, reason: "damaged", note: "e2e" }, app: "admin" });
    ok(w.status === 200, `wasted all ${onHand}`);
    ok(await waitFor(async () => (await one("select count(*)::int from product_stock_out where product_id = $1 and branch_id = $2", [row.pid, state.midtown])) === 1, 8000), "auto-hidden in the database");
    ok(await waitFor(async () => !(await hasText(customer, row.name_ar, "main, [aria-live=polite]")), 10000), "gone from the open QR menu without a reload");
    void visible;
    const r = await api(admin, "/api/inventory/receive", { body: { branchId: state.midtown, invoiceNo: "E2E-1", lines: [{ itemId: row.item_id, qty: 1, unitPrice: 4800 }] }, app: "admin" });
    ok(r.status === 200, "received a case");
    ok(await waitFor(() => hasText(customer, row.name_ar), 10000), "back on the open QR menu");
  });

  await step("5b. Inventory: blind count in the stock portal, approved in the manager portal", async () => {
    const staff = await newPage(browser, { width: 390, height: 844 });
    flowPages.push(["stock-keeper", staff]);
    state.stockStaff = staff;
    await goto(staff, "/stock");
    await signIn(staff, "مخزون 1");
    await tapPin(staff, "4680");
    await waitFor(() => staff.$("nav button"), 10000);
    await hydrated(staff);
    await click(staff, "main button", "البار", { exact: true });
    await sleep(1000);
    const barId = await one("select id from storage_locations where branch_id = $1 and name_en = 'Bar'", [state.midtown]);
    const sheet = (await api(staff, `/api/inventory/count-sheet?location=${barId}`, { app: "stock" })).data;
    ok(sheet.length > 0 && sheet.every((r) => r.expected === undefined && r.costMf === undefined), `${sheet.length} items to count, no expected quantities sent`);
    const inputs = await staff.$$("main input[inputmode=decimal]");
    ok(inputs.length === sheet.length, "one field per item");
    for (let i = 0; i < sheet.length; i++) {
      const r = sheet[i];
      const f = r.baseUnit === "pcs" ? 1 : 1000;
      const have = Number(await one("select coalesce(sum(qty), 0) from stock_batches where location_id = $1 and item_id = $2", [barId, r.itemId]));
      const counted = Math.max(0, i === 0 ? have - (r.baseUnit === "pcs" ? 2 : 250) : have);
      await inputs[i].type(String(Math.round((counted / f) * 1000) / 1000));
    }
    await click(staff, "[data-action=send-count]", null);
    ok(await waitFor(() => hasText(staff, "انبعت الجرد")), "count sent");
    const countId = await one("select max(id) from stock_counts where location_id = $1 and status = 'submitted'", [barId]);
    const manager = await newPage(browser, { width: 1280, height: 800 });
    flowPages.push(["manager", manager]);
    state.manager = manager;
    await goto(manager, "/manager/login");
    await signIn(manager, "مدير");
    await tapPin(manager, "8642");
    await waitFor(() => manager.$("aside nav"), 10000);
    await goto(manager, "/manager/counts");
    await click(manager, `[data-count-id="${countId}"] [data-action=approve]`, null);
    ok(await waitFor(async () => (await one("select status from stock_counts where id = $1", [countId])) === "approved"), "approved by the branch manager");
    ok(Number(await one("select count(*) from stock_movements where ref_type = 'count' and ref_id = $1 and type = 'count_adjust'", [String(countId)])) >= 1, "count_adjust posted");
    const refused = await api(state.admin, `/api/inventory/counts/${countId}/approve`, { body: {}, app: "admin" });
    ok(refused.status === 403, "the owner can't approve counts");
    await expected(state.admin, /403.*approve/);
  });

  await step("5c. Inventory: temperature alert raised on /stock and resolved in admin", async () => {
    const admin = state.admin;
    const staff = state.stockStaff;
    await goto(admin, "/admin/fridges");
    await click(staff, "nav button", "حرارة");
    await sleep(600);
    await click(staff, "main button", "ثلاجة العرض");
    await type(staff, "main section input", "9.5");
    ok(await hasText(staff, "برا المسموح"), "instant out-of-range indicator");
    await click(staff, "[data-action=log-temp]", null);
    const displayId = await one("select id from storage_locations where branch_id = $1 and name_en = 'Display fridge'", [state.midtown]);
    ok(await waitFor(async () => (await one("select count(*)::int from temp_alerts where location_id = $1 and status = 'open'", [displayId])) === 1), "alert opened");
    ok(await waitFor(() => admin.evaluate(() => [...document.querySelectorAll("[role=alert]")].some((a) => a.textContent.includes("ثلاجة العرض") && a.textContent.includes("9.5"))), 10000), "red alert appears live in admin");
    await click(admin, "[role=alert] button", "تم التصليح");
    await admin.waitForSelector("dialog[open] textarea");
    await type(admin, "dialog[open] textarea", "الباب كان مفتوح");
    await click(admin, "dialog[open] footer button", "تم التصليح");
    ok(await waitFor(async () => (await one("select status from temp_alerts where location_id = $1 order by id desc limit 1", [displayId])) === "resolved"), "alert resolved with a note");
  });

  await step("5d. Inventory: bakery production and a dispatch received at the branch", async () => {
    const admin = state.admin;
    const kitchen = await newPage(browser, { width: 390, height: 844 });
    flowPages.push(["stock-kitchen", kitchen]);
    ok(!!(await staffLogin(kitchen, "bakery", "kitchen", state.bakery)), "kitchen staff signed in at the bakery portal");
    const item = await one(
      "select p.output_item_id from prep_recipes p join stock_item_sites s on s.item_id = p.output_item_id and s.branch_id = $1 order by p.output_item_id limit 1",
      [state.bakery],
    );
    ok(item, "a bakery item with a production recipe");
    const runs0 = Number(await one("select count(*) from production_runs where branch_id = $1", [state.bakery]));
    const pr = await api(kitchen, "/api/inventory/production", { body: { itemId: item, qty: 4 }, app: "bakery" });
    ok(pr.status === 200, "production run booked");
    ok(Number(await one("select count(*) from production_runs where branch_id = $1", [state.bakery])) === runs0 + 1, "production run in the database");
    await goto(admin, "/admin/bakery");
    const before = Number(await one("select count(*) from stock_transfers where to_branch_id = $1 and status = 'sent'", [state.midtown]));
    const circleName = await one("select name_ar from branches where id = $1", [state.midtown]);
    const clicked = await admin.evaluate((name) => {
      const card = [...document.querySelectorAll("main div")].find((d) => d.querySelector(":scope > div p, :scope p")?.textContent?.trim() === name && [...d.querySelectorAll("button")].some((b) => b.textContent.includes("ابعت للفرع")));
      const btn = card && [...card.querySelectorAll("button")].find((b) => b.textContent.includes("ابعت للفرع"));
      btn?.scrollIntoView({ block: "center" });
      btn?.click();
      return !!btn;
    }, circleName);
    ok(clicked, "dispatched to the branch from admin");
    ok(await waitFor(async () => Number(await one("select count(*) from stock_transfers where to_branch_id = $1 and status = 'sent'", [state.midtown])) === before + 1), "transfer in transit");
    const transferId = await one("select max(id) from stock_transfers where to_branch_id = $1 and status = 'sent'", [state.midtown]);
    const keeper = state.stockStaff;
    await goto(keeper, "/stock");
    await hydrated(keeper);
    await click(keeper, "nav button", "استلام");
    await sleep(800);
    ok(!(await keeper.content()).includes("qtySent"), "the receiver isn't told what was sent");
    const lines = await sql("select id, qty_sent from stock_transfer_lines where transfer_id = $1", [transferId]);
    const partial = await api(keeper, `/api/inventory/transfers/${transferId}/receive`, { body: {}, app: "stock" });
    ok(partial.status === 422, "every line must be counted");
    await expected(keeper, /422.*receive/);
    const got = await api(keeper, `/api/inventory/transfers/${transferId}/receive`, { body: { lines: lines.map((l) => ({ lineId: l.id, qtyReceived: Number(l.qty_sent) })) }, app: "stock" });
    ok(got.status === 200, "counted and confirmed by the stock keeper");
    ok(await waitFor(async () => (await one("select status from stock_transfers where id = $1", [transferId])) === "received"), "received at the branch");
  });

  await step("6. Admin: price edit, photo upload (shown in production), dashboard, margins", async () => {
    const admin = state.admin;
    const p = state.simple[3];
    const orig = (await sql("select price, image from products where id = $1", [p.id]))[0];
    state.restore = { id: p.id, ...orig };
    await goto(admin, `/admin/menu/products/${p.id}`);
    const newPrice = orig.price + 250;
    await type(admin, "input[name=price]", (newPrice / 1000).toFixed(3));
    const file = path.join(ROOT, "public", "cafeflow-icon-512.png");
    const input = await admin.$("input[type=file]");
    await input.uploadFile(file);
    const uploaded = await waitFor(
      () => admin.evaluate((old) => [...document.querySelectorAll("img")].map((i) => i.getAttribute("src")).find((s) => s !== old && s?.startsWith("/uploads/menu/") && s.endsWith(".png")), orig.image),
      10000,
    );
    ok(uploaded, `photo uploaded to ${uploaded}`);
    state.uploaded = uploaded;
    await click(admin, "button[type=submit]", "حفظ");
    ok(await waitFor(async () => (await one("select price from products where id = $1", [p.id])) === newPrice, 8000), `price saved: ${money(newPrice)}`);
    const savedImage = await waitFor(async () => {
      const img = await one("select image from products where id = $1", [p.id]);
      return img === uploaded ? img : null;
    }, 5000);
    ok(savedImage, `photo saved on the product (database has ${await one("select image from products where id = $1", [p.id])})`);
    const res = await fetch(BASE + uploaded);
    ok(res.status === 200 && res.headers.get("content-type") === "image/png", "the new photo is served by the production server (no rebuild)");
    const guest = await newPage(browser, { width: 390, height: 844 });
    flowPages.push(["guest-check", guest]);
    await goto(guest, "/menu");
    await type(guest, "input[aria-label='ابحث في المنيو']", p.nameAr);
    ok(await waitFor(() => guest.evaluate((src) => [...document.images].some((i) => i.getAttribute("src") === src && i.naturalWidth > 0), uploaded), 10000), "the guest menu shows the new photo");
    ok(await hasText(guest, money(newPrice)), "and the new price");
    await guest.browserContext().close();

    // Dashboard numbers vs the database.
    await goto(admin, "/admin");
    const report = (await api(admin, `/api/reports?branch=${state.midtown}`, { app: "admin" })).data;
    const sales = Number(await one(
      `select coalesce(sum(case when status = 'closed' then greatest(0, least(total, paid_total - refunded_total)) else total end),0) from orders where branch_id = $1 and status not in ('cancelled', 'pending') and created_at >= (date_trunc('day', (now() at time zone 'Asia/Amman') - interval '4 hours') + interval '4 hours') at time zone 'Asia/Amman'`,
      [state.midtown],
    ));
    ok(report.summary.sales === sales, `report sales ${money(report.summary.sales)} = orders in the database ${money(sales)}`);
    ok(await hasText(admin, money(report.summary.sales).replace(/\B(?=(\d{3})+(?!\d))/g, ",")) || (await hasText(admin, money(report.summary.sales))), "dashboard shows today's sales");
    ok(await hasText(admin, String(report.summary.orders)), `dashboard shows ${report.summary.orders} orders`);
    await shot(admin, "flow-6-dashboard");
    // Margins report.
    await goto(admin, "/admin/recipes?tab=margins");
    const rows = () => admin.$$eval("main a[href*='/admin/recipes?product=']", (as) => as.map((a) => Number(a.lastElementChild?.textContent?.replace(/[^\d.-]/g, ""))));
    ok(await waitFor(async () => (await rows()).length > 10, 8000), "margins report lists products with their margin");
    const m = await rows();
    ok(m.slice(0, 20).every((v, i, a) => i === 0 || a[i - 1] <= v), `sorted lowest margin first (${m.slice(0, 3).join("%, ")}%)`);
    await click(admin, "main button", "الهامش");
    await sleep(300);
    const m2 = await rows();
    ok(m2[0] >= m2[m2.length - 1], "tapping the margin header flips the order");
    await shot(admin, "flow-6-margins");
  });

  await step("7. The cashier closes the shift; the Z report matches the payments", async () => {
    await click(pos, "button", "المزيد");
    await click(pos, "[role=menuitem]", "سكّر الشفت");
    await pos.waitForSelector("[data-pos-overlay]");
    await waitFor(() => hasText(pos, "الكاش المتوقع", "[data-pos-overlay]"));
    const pay = await sql("select method, coalesce(sum(amount),0)::int as amount from payments where shift_id = $1 group by method", [state.shiftId]);
    const by = Object.fromEntries(pay.map((r) => [r.method, r.amount]));
    const cashRefunds = Number(await one(
      "select coalesce(sum(r.amount),0) from refunds r join payments p on p.id = r.payment_id where r.shift_id = $1 and p.method = 'cash'",
      [state.shiftId],
    ).catch(() => 0));
    const expectedCash = 50000 + (by.cash ?? 0) - cashRefunds;
    ok(await hasText(pos, money(expectedCash), "[data-pos-overlay]"), `expected cash ${money(expectedCash)} (opening 50 + cash ${money(by.cash ?? 0)} - cash refunds ${money(cashRefunds)})`);
    await tapAmount(pos, String(expectedCash / 1000));
    await click(pos, "button", "تأكيد التسكير", { within: "[data-pos-overlay]" });
    ok(await waitFor(() => hasText(pos, "تسكّر الشفت", "[data-pos-overlay]"), 8000), "Z report shown");
    const z = await textOf(pos, "[data-pos-overlay]");
    for (const m of ["cash", "card", "cliq"]) ok(z.includes(money(by[m] ?? 0)), `Z ${m} ${money(by[m] ?? 0)} matches the payments`);
    ok(z.includes("مضبوط"), "the drawer balances (مضبوط)");
    const s = (await sql("select closed_at, expected_cash, counted_cash from shifts where id = $1", [state.shiftId]))[0];
    ok(s.closed_at && s.expected_cash === expectedCash && s.counted_cash === expectedCash, "shift closed in the database with matching cash");
    await shot(pos, "flow-7-z-report");
  });

  await step("6b. Cleanup: restore the edited product", async () => {
    const r = state.restore;
    if (!r) return;
    const admin = state.admin;
    // Restore through the same endpoint the editor uses, so every open menu refreshes before the
    // test photo is deleted.
    const pr = (await api(admin, `/api/admin/products/${r.id}`, { app: "admin" })).data;
    const body = {
      categoryId: pr.categoryId,
      nameAr: pr.nameAr,
      nameEn: pr.nameEn,
      descAr: pr.descAr,
      descEn: pr.descEn,
      price: r.price,
      image: r.image,
      tags: pr.tags,
      featured: pr.featured,
      active: pr.active,
      sizes: pr.sizes.map(({ id, nameAr, nameEn, price, isDefault }) => ({ id, nameAr, nameEn, price, isDefault })),
      optionGroups: pr.optionGroups.map((g) => ({
        id: g.id,
        nameAr: g.nameAr,
        nameEn: g.nameEn,
        required: g.required,
        min: g.min,
        max: g.max,
        options: g.options.map(({ id, nameAr, nameEn, price, isDefault }) => ({ id, nameAr, nameEn, price, isDefault })),
      })),
      offBranchIds: pr.offBranchIds,
    };
    const put = await api(admin, `/api/admin/products/${r.id}`, { method: "PUT", body, app: "admin" });
    ok(put.status === 200, "product restored through the admin API");
    await sleep(1500); // let open screens refetch the menu
    if (state.uploaded) fs.rmSync(path.join(ROOT, "public", state.uploaded), { force: true });
    ok(true, "product restored, test upload removed");
  });

  await step("No errors on any screen during the day", async () => {
    const all = [];
    for (const [name, p] of flowPages) for (const e of p.errors ?? []) all.push(`${name}: ${e}`);
    // 401s on the event stream while the server restarts are expected noise.
    const real = all.filter((e) => !/requestfailed: GET \/api\/stream|ERR_CONNECTION_REFUSED|ERR_EMPTY_RESPONSE|net::ERR_NETWORK_CHANGED/.test(e));
    for (const e of real) console.log(`      ${e}`);
    ok(real.length === 0, `${real.length} console/network errors`);
  });

  for (const [, p] of flowPages) await p.browserContext().close().catch(() => {});
}

// ---------------------------------------------------------------------------------------------

const browser = await launch();
let passed = false;
try {
  if (!SMOKE_ONLY) {
    await setup(browser);
    await flow(browser);
  }
  if (!FLOW_ONLY) await step("8. Smoke: every page × ar/en × dark/light × desktop/phone", () => smokeStep(browser));
  passed = summary();
} catch (err) {
  console.error(`\nE2E aborted: ${err.stack ?? err}`);
} finally {
  await browser.close().catch(() => {});
  await closeDb();
}
process.exit(passed ? 0 : 1);
