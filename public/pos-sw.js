/*
 * The till's service worker (scope /pos). It keeps the till usable with no connection:
 *  - the till page itself: network first; with no connection, the last copy this device saw
 *    (so a reload offline still opens the till and its offline sales, src/components/pos/lib/offline.ts);
 *  - the app's code (/_next/static, never changes under the same name): from the device first;
 *  - photos, icons and fonts: from the device, refreshed in the background.
 * API calls and live updates always go to the network: nothing is ever answered from here.
 */
const VERSION = "v1";
const PAGES = `cafeflow-pos-pages-${VERSION}`;
const CODE = `cafeflow-pos-code-${VERSION}`;
const ASSETS = `cafeflow-pos-assets-${VERSION}`;
const KEEP = [PAGES, CODE, ASSETS];
const MAX_CODE = 400;
const MAX_ASSETS = 600;
/** A page that hasn't answered in this long counts as offline: the guest is waiting. */
const PAGE_TIMEOUT_MS = 8000;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name.startsWith("cafeflow-pos-") && !KEEP.includes(name)) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

const isCode = (url) => url.pathname.startsWith("/_next/static/");
const isAsset = (url) =>
  url.pathname.startsWith("/uploads/") ||
  url.pathname.startsWith("/media/") ||
  url.pathname.startsWith("/_next/image") ||
  url.pathname.startsWith("/cafeflow-") ||
  /\.(png|jpe?g|webp|svg|ico|woff2?)$/.test(url.pathname);
const isTillPage = (url) => url.pathname === "/pos" || url.pathname.startsWith("/pos/");
/** Client-side navigations and router.refresh() ask for the page data, not the page: never from here. */
const isRscData = (req, url) => req.headers.get("RSC") === "1" || url.searchParams.has("_rsc");

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

const pageKey = (url) => new Request(url.origin + url.pathname);

async function tillPage(event, url) {
  const cache = await caches.open(PAGES);
  try {
    const res = await withTimeout(fetch(event.request), PAGE_TIMEOUT_MS);
    if (res.ok && res.status === 200 && res.type === "basic") event.waitUntil(cache.put(pageKey(url), res.clone()));
    return res;
  } catch {
    const kept = await cache.match(pageKey(url));
    return kept ?? offlinePage();
  }
}

async function fromDeviceFirst(event, cacheName, max) {
  const cache = await caches.open(cacheName);
  const kept = await cache.match(event.request);
  if (kept) return kept;
  const res = await fetch(event.request);
  if (res.ok && res.type === "basic") event.waitUntil(cache.put(event.request, res.clone()).then(() => trim(cacheName, max)));
  return res;
}

async function fromDeviceThenRefresh(event) {
  const cache = await caches.open(ASSETS);
  const kept = await cache.match(event.request);
  const fresh = fetch(event.request)
    .then((res) => {
      if (res.ok && res.type === "basic") return cache.put(event.request, res.clone()).then(() => trim(ASSETS, MAX_ASSETS)).then(() => res);
      return res;
    })
    .catch(() => null);
  if (kept) {
    event.waitUntil(fresh);
    return kept;
  }
  return (await fresh) ?? Response.error();
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (req.mode === "navigate" && isTillPage(url)) return event.respondWith(tillPage(event, url));
  if (isRscData(req, url)) return;
  if (isCode(url)) return event.respondWith(fromDeviceFirst(event, CODE, MAX_CODE));
  if (isAsset(url)) return event.respondWith(fromDeviceThenRefresh(event));
});

/**
 * The page sends what it already loaded before this worker was in charge (its code, styles, the
 * page itself), so the very first visit is enough to open the till offline later.
 */
self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "keep" || !Array.isArray(data.urls)) return;
  event.waitUntil(
    (async () => {
      const code = await caches.open(CODE);
      const assets = await caches.open(ASSETS);
      for (const raw of data.urls.slice(0, 300)) {
        try {
          const url = new URL(raw, self.location.origin);
          if (url.origin !== self.location.origin) continue;
          const target = isCode(url) ? code : isAsset(url) ? assets : null;
          if (!target || (await target.match(url.href))) continue;
          const res = await fetch(url.href);
          if (res.ok && res.type === "basic") await target.put(url.href, res);
        } catch {
          /* offline or gone: next time */
        }
      }
      if (typeof data.page === "string") {
        try {
          const url = new URL(data.page);
          if (isTillPage(url) && url.origin === self.location.origin) {
            const res = await fetch(url.origin + url.pathname, { credentials: "include" });
            if (res.ok && res.status === 200 && res.type === "basic") await (await caches.open(PAGES)).put(pageKey(url), res);
          }
        } catch {
          /* offline: the next visit keeps it */
        }
      }
      await trim(CODE, MAX_CODE);
    })(),
  );
});

function offlinePage() {
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CafeFlow</title><style>body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#0b0b0b;color:#f2f2f2;font-family:system-ui,sans-serif;text-align:center;padding:24px}
button{margin-top:20px;min-height:48px;padding:0 28px;border:0;border-radius:999px;background:#c75b1e;color:#fff;font-size:16px;font-weight:700}</style></head>
<body><div><h1 style="font-size:22px">مافي اتصال بالإنترنت</h1><p>شاشة الكاشير مش محفوظة على هالجهاز لسا. افتحها مرة وحدة والنت شغال.</p>
<p lang="en" dir="ltr" style="color:#9a9a9a">No connection, and this till page isn't saved on this device yet. Open it once while online.</p>
<button onclick="location.reload()">جرّب مرة ثانية · Try again</button></div></body></html>`;
  return new Response(html, { status: 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
