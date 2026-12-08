// Local dev helper: opens the customer menu (table 1), waiter, POS and admin in one Chrome window, already logged in.
// Usage: PPT=<path to puppeteer-core> node scripts/open-local.js
/* eslint-disable @typescript-eslint/no-require-imports -- plain CommonJS Node script */
const path = require('path');
const { spawn } = require('child_process');
const puppeteer = require(process.env.PPT || 'puppeteer-core');

const BASE = 'http://localhost:3410';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9334;
const PROFILE = path.join(__dirname, '..', '.chrome-dev-profile');
const TABLE_TOKEN = process.env.TABLE;

async function staffLogin(page, app, name, pin) {
  return page.evaluate(async ({ app, name, pin }) => {
    const r = await fetch('/api/auth/staff/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app, name, pin }) });
    return r.status;
  }, { app, name, pin });
}

(async () => {
  spawn(CHROME, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, '--start-maximized',
    '--no-first-run', '--no-default-browser-check', 'about:blank'], { detached: true, stdio: 'ignore' }).unref();
  let browser;
  for (let i = 0; i < 40 && !browser; i++) {
    try { browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${PORT}`, defaultViewport: null }); }
    catch { await new Promise((r) => setTimeout(r, 500)); }
  }
  const [first] = await browser.pages();
  await first.goto(BASE + '/admin/login', { waitUntil: 'domcontentloaded' });
  console.log('admin', await first.evaluate(async () => (await fetch('/api/auth/owner/login', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'owner@cafeflow.local', password: 'demo-owner-2026' }) })).status));
  console.log('waiter', await staffLogin(first, 'waiter', 'ويتر 1', '1357'));
  console.log('pos', await staffLogin(first, 'pos', 'كاشير 1', '2468'));
  // table tokens change on every reseed: look up table 1 (falls back to env TABLE)
  const token = process.env.TABLE || await first.evaluate(async () => {
    for (let b = 1; b <= 8; b++) {
      const r = await fetch(`/api/admin/tables?branch=${b}`);
      if (!r.ok) continue;
      const data = await r.json();
      const list = Array.isArray(data) ? data : (data.tables || []);
      const t = list.find((x) => String(x.label) === '1' && x.active !== false) || list[0];
      if (t && t.token) return t.token;
    }
    return null;
  }) || TABLE_TOKEN;
  console.log('table 1 token', token);
  await first.goto(BASE + '/admin', { waitUntil: 'domcontentloaded' });
  for (const url of ['/pos', '/waiter', `/t/${token}`]) {
    const p = await browser.newPage();
    await p.goto(BASE + url, { waitUntil: 'domcontentloaded' });
  }
  await browser.disconnect();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
