/**
 * Shared helpers for the headless-Chrome end-to-end tests (tests/e2e/*.mjs).
 * They run against a running server (by default the production server on :3410 started by
 * start-cafeflow.bat) and talk to the same Postgres database for setup and checks.
 *
 * Env: E2E_BASE (default http://localhost:3410), CHROME_PATH (default: Chrome on Windows),
 *      E2E_HEADFUL=1 to watch it, E2E_SHOTS=<dir> to keep screenshots (default logs/e2e).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import pg from "pg";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const BASE = (process.env.E2E_BASE ?? "http://localhost:3410").replace(/\/$/, "");
export const SHOTS = process.env.E2E_SHOTS ?? path.join(ROOT, "logs", "e2e");
const HOST = new URL(BASE).hostname;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------------------------
// Database

function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const file = path.join(ROOT, ".env.local");
  const m = /^\s*DATABASE_URL\s*=\s*(.+)\s*$/m.exec(fs.readFileSync(file, "utf8"));
  if (!m) throw new Error("DATABASE_URL not found in .env.local");
  return m[1].replace(/^["']|["']$/g, "");
}

let pool;
export async function sql(text, params = []) {
  if (!pool) {
    pool = new pg.Pool({ connectionString: databaseUrl(), max: 3 });
    pool.on("error", () => {});
  }
  const { rows } = await pool.query(text, params);
  return rows;
}
export async function one(text, params = []) {
  const rows = await sql(text, params);
  return rows[0] ? Object.values(rows[0])[0] : undefined;
}
export async function closeDb() {
  await pool?.end().catch(() => {});
  pool = undefined;
}

// ---------------------------------------------------------------------------------------------
// Results

const results = [];

export function ok(cond, msg) {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`    ok  ${msg}`);
}

export async function step(name, fn) {
  const t0 = Date.now();
  console.log(`\n▶ ${name}`);
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t0 });
  } catch (err) {
    console.log(`    ✗ ${err.message}`);
    results.push({ name, ok: false, ms: Date.now() - t0, error: err.message });
  }
}

export function summary() {
  const failed = results.filter((r) => !r.ok);
  console.log("\n──────────────── e2e summary ────────────────");
  for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}  (${(r.ms / 1000).toFixed(1)} s)${r.ok ? "" : `\n      ${r.error}`}`);
  console.log(`\n${results.length - failed.length}/${results.length} steps passed`);
  return failed.length === 0;
}

export const waitFor = async (fn, ms = 15000, stepMs = 250) => {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch {
      /* retry */
    }
    await sleep(stepMs);
  }
  return false;
};

// ---------------------------------------------------------------------------------------------
// Browser

export async function launch() {
  return puppeteer.launch({
    executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: process.env.E2E_HEADFUL ? false : true,
    args: ["--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", "--autoplay-policy=no-user-gesture-required"],
    protocolTimeout: 120_000,
  });
}

/** Errors seen by a page: console errors, page errors, failed requests and HTTP >= 400 responses. */
export function trackErrors(page, { allow = [] } = {}) {
  const errors = [];
  const allowed = (s) => allow.some((re) => re.test(s));
  page.on("pageerror", (e) => !allowed(e.message) && errors.push(`pageerror: ${e.message.split("\n")[0]}`));
  page.on("console", (m) => {
    const text = m.text();
    if (m.type() === "error" || /hydrat/i.test(text)) {
      // Network failures are reported (with the URL) by the response/requestfailed handlers.
      if (/^Failed to load resource/.test(text)) return;
      if (!allowed(text)) errors.push(`console.${m.type()}: ${text.slice(0, 300)}`);
    }
  });
  page.on("requestfailed", (req) => {
    const url = req.url();
    const why = req.failure()?.errorText ?? "";
    // Aborted on navigation/unmount: event streams, media range requests, RSC prefetches.
    if (/ERR_ABORTED/.test(why) && (/\/api\/stream|\/animations\/|\/uploads\/|_rsc=|\/_next\//.test(url) || req.resourceType() === "eventsource" || req.resourceType() === "media")) return;
    if (!allowed(url)) errors.push(`requestfailed: ${req.method()} ${url.replace(BASE, "")} ${why}`);
  });
  page.on("response", (res) => {
    const status = res.status();
    if (status < 400) return;
    const url = res.url();
    const line = `HTTP ${status}: ${res.request().method()} ${url.replace(BASE, "")}`;
    if (!allowed(line)) errors.push(line);
  });
  return errors;
}

/**
 * A fresh, isolated browser context (own cookies) with theme/lang cookies set.
 * Returns the page with `page.errors` (see trackErrors).
 */
export async function newPage(browser, { width = 1280, height = 800, theme = "dark", lang = "ar", mobile = width < 600, allow = [] } = {}) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
  await page.setCookie({ name: "cafeflow-theme", value: theme, domain: HOST, path: "/" }, { name: "lang", value: lang, domain: HOST, path: "/" });
  // Record print() calls instead of opening a dialog.
  await page.evaluateOnNewDocument(() => {
    window.__prints = 0;
    window.print = () => {
      window.__prints++;
    };
  });
  page.setDefaultTimeout(20_000);
  page.errors = trackErrors(page, { allow });
  return page;
}

export async function goto(page, url, opts = {}) {
  const res = await page.goto(url.startsWith("http") ? url : BASE + url, { waitUntil: "networkidle2", timeout: 60_000, ...opts });
  await hydrated(page);
  return res;
}

/** Waits until React has hydrated the page (event handlers attached to DOM nodes). */
export async function hydrated(page, ms = 15000) {
  const okHydrated = await waitFor(
    () =>
      page.evaluate(() => {
        const el = document.querySelector("button, a[href], input");
        if (!el) return document.readyState === "complete";
        return Object.keys(el).some((k) => k.startsWith("__reactProps$") || k.startsWith("__reactFiber$"));
      }),
    ms,
    100,
  );
  if (!okHydrated) throw new Error(`page did not hydrate: ${page.url()}`);
  await page.evaluate(() => document.fonts?.ready);
}

export async function api(page, url, { body, method, app } = {}) {
  return page.evaluate(
    async (url, body, method, app) => {
      const res = await fetch(url, {
        method: method ?? (body === undefined ? "GET" : "POST"),
        headers: { "content-type": "application/json", ...(app ? { "x-cafeflow-app": app } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = text;
      }
      return { status: res.status, data };
    },
    url,
    body,
    method,
    app,
  );
}

export async function shot(page, name, opts = {}) {
  fs.mkdirSync(SHOTS, { recursive: true });
  const file = path.join(SHOTS, `${name}.png`);
  await page.screenshot({ path: file, fullPage: !!opts.fullPage });
  return file;
}

// ---------------------------------------------------------------------------------------------
// Real clicks (through the mouse at the element's centre, so an overlay that swallows clicks fails)

/**
 * Finds a visible element matching `selector` whose text (or aria-label) contains `text`, scrolls
 * it into view, checks nothing covers its centre, and clicks it with the mouse.
 */
export async function click(page, selector, text, { exact = false, within, timeout = 10000, nth = 0 } = {}) {
  const find = () =>
    page.evaluateHandle(
      (selector, text, exact, within, nth) => {
        const root = within ? document.querySelector(within) : document;
        if (!root) return null;
        const norm = (s) => (s ?? "").replace(/\s+/g, " ").trim();
        const visible = (el) => {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0.05;
        };
        const matches = [...root.querySelectorAll(selector)].filter((el) => {
          if (!visible(el)) return false;
          if (text == null) return true;
          const hay = [norm(el.textContent), norm(el.getAttribute("aria-label")), norm(el.getAttribute("title"))];
          return hay.some((h) => (exact ? h === text : h.includes(text)));
        });
        return matches[nth] ?? null;
      },
      selector,
      text,
      exact,
      within,
      nth,
    );
  const what = `${selector}${text != null ? ` "${text}"` : ""}${within ? ` in ${within}` : ""}`;
  const deadline = Date.now() + timeout;
  let lastProblem = `no visible ${what}`;
  while (Date.now() < deadline) {
    const h = await find();
    const el = h.asElement();
    if (!el) {
      await h.dispose();
      await sleep(200);
      continue;
    }
    try {
      await el.evaluate((n) => n.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }));
      await sleep(80);
      const covered = await el.evaluate((n) => {
        const r = n.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!top || n === top || n.contains(top) || top.contains(n) || top.closest("label")?.contains(n)) return null;
        const d = (x) => `${x.tagName.toLowerCase()}${x.id ? `#${x.id}` : ""}.${String(x.className?.baseVal ?? x.className ?? "").split(" ").slice(0, 3).join(".")}`;
        return d(top);
      });
      if (covered) {
        // An exit animation (a fading backdrop) clears by itself; a stuck overlay doesn't.
        lastProblem = `${what} is covered by ${covered} (not clickable)`;
        await sleep(200);
        continue;
      }
      await el.click();
      return el;
    } catch (err) {
      if (!/not clickable|detached|not an Element|Node is|Execution context/.test(err.message)) throw err;
      lastProblem = `${what}: ${err.message}`;
      await sleep(200);
    }
  }
  throw new Error(lastProblem);
}

/** Types into an input found by selector (clears it first). */
export async function type(page, selector, value, { clear = true } = {}) {
  const el = await page.waitForSelector(selector, { visible: true });
  await el.click();
  if (clear) {
    await el.evaluate((e) => {
      e.focus();
      e.select?.();
    });
    await page.keyboard.press("Backspace");
  }
  await el.type(String(value), { delay: 15 });
  return el;
}

export const textOf = (page, selector = "body") => page.$eval(selector, (el) => el.innerText).catch(() => "");
export const hasText = async (page, text, selector = "body") => (await textOf(page, selector)).includes(text);

// ---------------------------------------------------------------------------------------------
// Page health: used by the smoke pass

/**
 * Checks a loaded page and returns a list of problems:
 * - horizontal overflow (page wider than the viewport)
 * - broken images
 * - visible buttons/links covered by another element (not clickable)
 * - text clipped by its box (single-line overflow without an ellipsis, or vertical clipping)
 * - low contrast text (< 3:1; large or bold text is not exempt below 3:1)
 */
export async function auditPage(page) {
  return page.evaluate(() => {
    const problems = [];
    const vw = document.documentElement.clientWidth;
    const describe = (el) => {
      const txt = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("alt") || "").replace(/\s+/g, " ").trim().slice(0, 40);
      const cls = String(el.className?.baseVal ?? el.className ?? "").split(" ").filter(Boolean).slice(0, 4).join(".");
      return `<${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}>${txt ? ` "${txt}"` : ""}`;
    };
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return false;
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) < 0.05) return false;
      }
      return true;
    };
    const inScroller = (el) => {
      for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (/(auto|scroll|hidden|clip)/.test(cs.overflowX) && n.scrollWidth > n.clientWidth + 1) return true;
      }
      return false;
    };

    // 1. horizontal overflow
    const sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    if (sw > vw + 1) {
      const offenders = [...document.querySelectorAll("body *")]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return visible(el) && (r.right > vw + 1 || r.left < -1) && !inScroller(el) && getComputedStyle(el).position !== "fixed";
        })
        .slice(0, 3)
        .map(describe);
      problems.push(`overflow: page is ${sw}px wide in a ${vw}px viewport ${offenders.join(", ")}`);
    }

    // 2. broken images
    for (const img of document.images) {
      if (img.complete && img.naturalWidth === 0 && img.getAttribute("src")) problems.push(`broken image: ${img.getAttribute("src")}`);
    }

    // 3. covered controls (in the viewport only). With a modal open, only its own controls count.
    const vh = window.innerHeight;
    const modals = [...document.querySelectorAll("[aria-modal=true], dialog[open], [data-pos-overlay]")].filter(visible);
    const scope = modals.length ? modals[modals.length - 1] : document;
    const fixedAncestor = (n) => {
      for (; n && n !== document.body; n = n.parentElement) {
        const p = getComputedStyle(n).position;
        if (p === "fixed" || p === "sticky") return n;
      }
      return null;
    };
    const controls = [...scope.querySelectorAll("button:not([disabled]), a[href], input:not([type=hidden]):not([disabled]), select, [role=button]")].filter(visible);
    let covered = 0;
    for (const el of controls) {
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      if (x < 0 || y < 0 || x > vw || y > vh) continue;
      // Scrolled out of view inside a clipping container (a scrollable list): not on screen.
      let clippedAway = false;
      for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.overflowX === "visible" && cs.overflowY === "visible") continue;
        const cr = n.getBoundingClientRect();
        if (x < cr.left || x > cr.right || y < cr.top || y > cr.bottom) {
          clippedAway = true;
          break;
        }
      }
      if (clippedAway) continue;
      const top = document.elementFromPoint(x, y);
      if (!top || el === top || el.contains(top) || top.contains(el) || top.closest("label")?.contains(el)) continue;
      // Content scrolled under a sticky/fixed bar is fine; a full-screen fixed layer over it is not.
      const bar = fixedAncestor(top);
      if (bar && bar !== fixedAncestor(el)) {
        const br = bar.getBoundingClientRect();
        if (br.width * br.height < vw * vh * 0.6) continue;
      }
      // Inside a scroll container, partly scrolled out of view under a sibling: fine.
      if (bar && bar === fixedAncestor(el) && bar !== top) {
        let scroller = null;
        for (let n = el.parentElement; n && n !== bar; n = n.parentElement) {
          if (/(auto|scroll)/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight) scroller = n;
        }
        if (scroller && !scroller.contains(top)) continue;
      }
      if (covered++ < 4) problems.push(`not clickable: ${describe(el)} is covered by ${describe(top)}`);
    }

    // 4. clipped text
    let clipped = 0;
    for (const el of document.querySelectorAll("body *")) {
      if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      if (!visible(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.textOverflow === "ellipsis" || cs.webkitLineClamp !== "none") continue;
      const hiddenX = /(hidden|clip)/.test(cs.overflowX);
      const hiddenY = /(hidden|clip)/.test(cs.overflowY);
      const sr = el.closest(".sr-only") || (cs.position === "absolute" && el.clientWidth <= 1);
      if (sr) continue;
      if (hiddenX && el.scrollWidth > el.clientWidth + 2) {
        if (clipped++ < 4) problems.push(`clipped text (x): ${describe(el)} ${el.scrollWidth}>${el.clientWidth}`);
      } else if (hiddenY && el.scrollHeight > el.clientHeight + 3 && el.clientHeight > 0) {
        if (clipped++ < 4) problems.push(`clipped text (y): ${describe(el)} ${el.scrollHeight}>${el.clientHeight}`);
      }
    }

    // 5. contrast
    // Any CSS colour (rgb, oklab, color-mix...) to rgba, through a 1×1 canvas.
    const cv = document.createElement("canvas");
    cv.width = cv.height = 1;
    const cx = cv.getContext("2d", { willReadFrequently: true });
    const colorCache = new Map();
    const parse = (c) => {
      if (!c || c === "transparent") return null;
      if (colorCache.has(c)) return colorCache.get(c);
      cx.clearRect(0, 0, 1, 1);
      cx.fillStyle = "rgba(0,0,0,0)";
      cx.fillStyle = c;
      cx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = cx.getImageData(0, 0, 1, 1).data;
      const out = { r, g, b, a: a / 255 };
      colorCache.set(c, out);
      return out;
    };
    const lum = ({ r, g, b }) => {
      const f = (v) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const blend = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
    const bgLayers = (n) => {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== "none" && !/^url\(/.test(cs.backgroundImage)) return "skip";
      const c = parse(cs.backgroundColor);
      return c && c.a > 0 ? c : null;
    };
    /**
     * Background under the element's centre, from the painted stack (so sliding thumbs and other
     * siblings count). Returns "hidden" when something else is painted over the text there.
     */
    const bgOf = (el) => {
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      let chain;
      if (x >= 0 && y >= 0 && x < vw && y < window.innerHeight) {
        const stack = document.elementsFromPoint(x, y);
        const i = stack.indexOf(el);
        if (i > 0 && stack.slice(0, i).some((n) => !el.contains(n))) return "hidden";
        chain = i >= 0 ? stack.slice(i) : null;
      }
      if (!chain) {
        chain = [];
        for (let n = el; n; n = n.parentElement) chain.push(n);
      }
      // Sliding thumbs: an absolutely positioned, text-less layer under the text (a child of the
      // element or of one of its ancestors) that hit-testing may not report.
      const cxp = r.left + r.width / 2;
      const cyp = r.top + r.height / 2;
      const isThumb = (n) => {
        if (n === el || n.contains(el) || n.textContent.trim()) return false;
        if (getComputedStyle(n).position !== "absolute") return false;
        const nr = n.getBoundingClientRect();
        return cxp >= nr.left && cxp <= nr.right && cyp >= nr.top && cyp <= nr.bottom;
      };
      const withThumbs = [];
      for (const n of chain) {
        const thumbs = n === el || n.contains(el) ? [...n.children].filter(isThumb) : [];
        withThumbs.push(...thumbs, n);
      }
      chain = withThumbs;
      const layers = [];
      for (const n of chain) {
        if (n.tagName === "IMG" || n.tagName === "VIDEO" || n.tagName === "CANVAS") return null;
        const c = bgLayers(n);
        if (c === "skip") return null;
        if (c) {
          layers.push(c);
          if (c.a >= 1) break;
        }
      }
      let out = { r: 255, g: 255, b: 255, a: 1 };
      for (const c of layers.reverse()) out = blend(c, out);
      return out;
    };
    let low = 0;
    for (const el of scope.querySelectorAll("*")) {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1)) continue;
      if (!visible(el) || el.closest("[disabled], [aria-disabled=true], .pos-print-root, .sr-only, svg, video")) continue;
      const er = el.getBoundingClientRect();
      if (er.width <= 2 || er.height <= 2) continue;
      let faded = false;
      for (let n = el; n; n = n.parentElement) if (Number(getComputedStyle(n).opacity) < 0.95) faded = true;
      if (faded) continue;
      const cs = getComputedStyle(el);
      const fg = parse(cs.color);
      const bg = bgOf(el);
      if (!fg || !bg || bg === "hidden") continue;
      const fgc = fg.a < 1 ? blend(fg, bg) : fg;
      const L1 = lum(fgc);
      const L2 = lum(bg);
      const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      if (ratio < 3 && low++ < 4) problems.push(`low contrast ${ratio.toFixed(2)}:1: ${describe(el)} (${cs.color} on rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)}))`);
    }
    return problems;
  });
}

export const STAFF = {
  waiter: { role: "waiter", pin: "1357" },
  cashier: { role: "cashier", pin: "2468" },
  manager: { role: "manager", pin: "8642" },
  kitchen: { role: "kitchen", pin: "3579" },
  stock: { role: "stock", pin: "4680" },
};

/**
 * Staff PIN login through the API, as `who` (waiter | cashier | manager | kitchen | stock). The
 * name comes from the database, so no wrong PIN is ever tried (5 wrong PINs lock a person for 30 s).
 * Leaves the page on /<app>.
 */
export async function staffLogin(page, app, who, branchId) {
  const { role, pin } = STAFF[who];
  const name = await one("select name from staff where role = $1 and active order by id limit 1", [role]);
  const home = await one("select coalesce(branch_id, (select id from branches where slug = 'midtown')) from staff where role = $1 and active order by id limit 1", [role]);
  await goto(page, `/${app}`);
  const r = await api(page, "/api/auth/staff/login", { body: { app, name, pin, branchId: branchId ?? home } });
  if (r.status !== 200) throw new Error(`${app} login as ${who} failed: ${JSON.stringify(r)}`);
  return r.data;
}

export async function adminLogin(page) {
  await goto(page, "/admin/login");
  const r = await api(page, "/api/auth/owner/login", { body: { email: "owner@cafeflow.local", password: "demo-owner-2026" } });
  if (r.status !== 200) throw new Error(`admin login failed ${JSON.stringify(r)}`);
}
