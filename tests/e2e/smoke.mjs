/**
 * Smoke pass: every page in Arabic and English, dark and light, on desktop (1280×800) and, where
 * the app is used on one, a phone (390×844); the POS also on a landscape tablet (1024×768).
 * Each page must load without console errors, failed requests or hydration warnings, hydrate
 * (be interactive), and pass auditPage (no overflow, broken images, covered controls, clipped
 * text or unreadable contrast).
 */
import { adminLogin, api, auditPage, click, goto, newPage, one, ok, sleep, staffLogin } from "./lib.mjs";

const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 390, height: 844 },
  tablet: { width: 1024, height: 768 },
};

async function pageList() {
  const midtown = await one("select id from branches where slug = 'midtown'");
  const otherSlug = await one("select slug from branches where kind = 'store' and slug <> 'midtown' and active order by id limit 1");
  // A table with no open order, so the QR page shows the menu.
  const token = await one(
    `select t.token from tables t where t.branch_id = $1 and t.active
       and not exists (select 1 from orders o where o.table_id = t.id and o.status not in ('closed','cancelled'))
     order by t.sort desc limit 1`,
    [midtown],
  );
  const productId = await one("select p.id from products p join product_sizes s on s.product_id = p.id where p.active group by p.id order by count(*) desc, p.id limit 1");
  const P = ["desktop", "phone"];
  const D = ["desktop"];
  return [
    { path: "/", auth: null, vps: P },
    { path: "/menu", auth: null, vps: P },
    { path: `/menu?branch=${otherSlug}`, auth: null, vps: ["phone"] },
    {
      path: `/t/${token}`,
      label: "/t/<token>",
      auth: null,
      vps: P,
      extra: [
        {
          name: "product view",
          run: async (page) => {
            await click(page, "button[aria-label]", null, { within: "section[data-cat]" });
            await page.waitForSelector("[role=dialog][aria-modal=true]");
            await sleep(700);
          },
        },
      ],
    },
    { path: "/admin/login", auth: null, vps: P },
    { path: "/waiter", label: "/waiter (login)", auth: null, vps: P },
    { path: "/pos", label: "/pos (login)", auth: null, vps: ["desktop", "tablet"] },
    { path: "/stock", label: "/stock (login)", auth: null, vps: P },
    { path: "/bakery", label: "/bakery (login)", auth: null, vps: P },
    { path: "/manager/login", auth: null, vps: P },
    { path: "/no-such-page", auth: null, vps: P, status: 404 },
    { path: "/dev/ui", auth: null, vps: D, status: 404 }, // off in production

    { path: "/admin", auth: "admin", vps: P },
    { path: "/admin/menu", auth: "admin", vps: P },
    { path: `/admin/menu/products/${productId}`, label: "/admin/menu/products/<id>", auth: "admin", vps: P },
    { path: "/admin/tables", auth: "admin", vps: P },
    { path: "/admin/staff", auth: "admin", vps: P },
    { path: "/admin/settings", auth: "admin", vps: P },
    { path: "/admin/recipes", auth: "admin", vps: P },
    { path: "/admin/recipes?tab=margins", auth: "admin", vps: P },
    { path: "/admin/recipes?tab=preps", auth: "admin", vps: P },
    { path: "/admin/inventory", auth: "admin", vps: P },
    ...["moves", "transfers", "reorder", "locations", "setup"].map((tab) => ({ path: `/admin/inventory?tab=${tab}`, auth: "admin", vps: P })),
    { path: "/admin/inventory?site=all", auth: "admin", vps: P },
    { path: "/admin/fridges", auth: "admin", vps: P },
    { path: "/admin/bakery", auth: "admin", vps: P },
    { path: "/admin/suppliers", auth: "admin", vps: P },
    { path: "/admin/counts", auth: "admin", vps: P },
    ...["reports", "hr", "hr?tab=roster", "hr?tab=reports", "hr?tab=people", "hr?tab=devices"].map((x) => ({ path: `/admin/${x}`, auth: "admin", vps: P })),
    { path: "/admin/print/day", auth: "admin", vps: D, skipAudit: ["low contrast"] },
    ...["", "/reports", "/inventory", "/inventory?tab=transfers", "/counts", "/fridges", "/attendance", "/attendance?tab=roster", "/attendance?tab=reports"].map((x) => ({ path: `/manager${x}`, auth: "manager", vps: P })),
    { path: "/admin/print/tables", auth: "admin", vps: D, skipAudit: ["low contrast"] },

    { path: "/waiter", auth: "waiter", vps: P },
    {
      path: "/pos",
      auth: "pos",
      vps: ["desktop", "tablet"],
      extra: [
        { name: "orders view", run: (page) => clickNav(page, 1) },
        { name: "reports view", run: (page) => clickNav(page, 2) },
      ],
    },
    {
      path: "/stock",
      auth: "stock",
      vps: P,
      extra: [1, 2, 3].map((i) => ({ name: `tab ${i + 1}`, run: (page) => clickTab(page, i) })),
    },
    {
      path: "/bakery",
      auth: "bakery",
      vps: P,
      extra: [1, 2, 3, 4, 5].map((i) => ({ name: `tab ${i + 1}`, run: (page) => clickTab(page, i) })),
    },
  ];
}

async function clickNav(page, index) {
  const buttons = await page.$$("header nav button");
  if (!buttons[index]) throw new Error("POS nav button missing");
  await buttons[index].click();
  await sleep(900);
}

async function clickTab(page, index) {
  const buttons = await page.$$("nav button");
  if (!buttons[index]) return;
  await buttons[index].click();
  await sleep(800);
}

async function login(page, auth) {
  if (auth === "admin") return adminLogin(page);
  if (auth === "waiter") return staffLogin(page, "waiter", "waiter");
  if (auth === "pos") {
    await staffLogin(page, "pos", "cashier");
    const s = await api(page, "/api/shifts", { app: "pos" });
    if (!s.data?.shift) await api(page, "/api/shifts", { body: { openingCash: 0 }, app: "pos" });
    return;
  }
  if (auth === "stock") return staffLogin(page, "stock", "stock");
  if (auth === "bakery") return staffLogin(page, "bakery", "kitchen");
  if (auth === "manager") return staffLogin(page, "manager", "manager");
}

/** Runs the smoke pass; returns the list of problems (empty = pass). */
export async function runSmoke(browser, { langs = ["ar", "en"], themes = ["dark", "light"] } = {}) {
  const pages = await pageList();
  const problems = new Map(); // message -> Set of variants
  const add = (where, msg, variant) => {
    const key = `${where}: ${msg}`;
    if (!problems.has(key)) problems.set(key, new Set());
    problems.get(key).add(variant);
  };
  let checked = 0;

  for (const lang of langs) {
    for (const theme of themes) {
      for (const vpName of Object.keys(VIEWPORTS)) {
        const groups = new Map();
        for (const p of pages) if (p.vps.includes(vpName)) groups.set(p.auth, [...(groups.get(p.auth) ?? []), p]);
        for (const [auth, list] of groups) {
          const page = await newPage(browser, { ...VIEWPORTS[vpName], theme, lang, allow: [/HTTP 404: GET \/no-such-page/] });
          const variant = `${lang}/${theme}/${vpName}`;
          try {
            if (auth) await login(page, auth);
            for (const p of list) {
              const where = `${p.label ?? p.path} @${vpName}`;
              page.errors.length = 0;
              try {
                const res = await goto(page, p.path);
                const status = res?.status() ?? 0;
                if (status !== (p.status ?? 200)) add(where, `HTTP ${status}`, variant);
                await sleep(500);
                const audits = [{ name: "", problems: await auditPage(page) }];
                for (const x of p.extra ?? []) {
                  try {
                    await x.run(page);
                    audits.push({ name: x.name, problems: await auditPage(page) });
                  } catch (err) {
                    add(where, `${x.name}: ${err.message}`, variant);
                  }
                }
                for (const a of audits) for (const m of a.problems) if (!(p.skipAudit ?? []).some((s) => m.startsWith(s))) add(where, `${a.name ? `[${a.name}] ` : ""}${m}`, variant);
                for (const e of page.errors) add(where, e, variant);
                checked++;
              } catch (err) {
                add(where, `failed to load: ${err.message}`, variant);
              }
            }
          } catch (err) {
            add(`${auth} login @${vpName}`, err.message, variant);
          } finally {
            await page.browserContext().close();
          }
        }
      }
    }
  }

  const out = [...problems].map(([k, v]) => `${k}  [${[...v].join(", ")}]`);
  console.log(`    checked ${checked} page loads`);
  for (const line of out) console.log(`    ✗ ${line}`);
  return out;
}

export async function smokeStep(browser) {
  const problems = await runSmoke(browser);
  ok(problems.length === 0, `every page loads clean in ar/en × dark/light (${problems.length} problem${problems.length === 1 ? "" : "s"})`);
}
