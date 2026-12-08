import type { NextConfig } from "next";

/** Cloudflare Web Analytics (the tunnel adds its counter to every page): its script, and where it reports. */
const CF_ANALYTICS = { script: "https://static.cloudflareinsights.com", report: "https://cloudflareinsights.com" };

/** HyperPay's servers: its card form script, styles and fields on the card page (/pay/card/:id). */
const PAY = "https://eu-test.oppwa.com https://eu-prod.oppwa.com https://*.oppwa.com";

/**
 * Content Security Policy: the browser only runs scripts, loads styles and sends forms where this
 * says. Same site only, plus HyperPay on the payment pages; 3-D Secure opens the card's bank (any
 * https site) in a frame / form, so payment pages allow https frames and forms. No
 * upgrade-insecure-requests: tills on the café network open the system over plain http.
 */
const csp = (pay: boolean) =>
  [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' ${CF_ANALYTICS.script}${pay ? ` ${PAY}` : ""}`,
    `style-src 'self' 'unsafe-inline'${pay ? ` ${PAY}` : ""}`,
    "img-src 'self' data: blob: https:",
    `font-src 'self' data:${pay ? ` ${PAY}` : ""}`,
    `connect-src 'self' ${CF_ANALYTICS.report}${pay ? ` ${PAY}` : ""}`,
    `frame-src 'self'${pay ? " https:" : ""}`,
    "media-src 'self' blob:",
    "worker-src 'self'",
    "manifest-src 'self'",
    `form-action 'self'${pay ? " https:" : ""}`,
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "object-src 'none'",
  ].join("; ");

/** Sent on every page and API answer (what payment companies' and banks' website scans look for). */
const SECURITY_HEADERS = [
  // Browsers that once saw the site over https never try plain http for it again (a year).
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // No other site may show these pages inside a frame (clickjacking).
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: `camera=(), microphone=(), geolocation=(), usb=(), payment=(self "https://eu-test.oppwa.com" "https://eu-prod.oppwa.com"), screen-wake-lock=(self)` },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  { key: "Content-Security-Policy", value: csp(false) },
];

const nextConfig: NextConfig = {
  // A second build can be checked beside the running server: NEXT_DIST_DIR=.next-check next build
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Don't announce the framework (one less hint for scanners).
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // The payment pages also allow HyperPay's card form (a later rule wins for the same header).
      { source: "/pay/:path*", headers: [{ key: "Content-Security-Policy", value: csp(true) }] },
      // The till's service worker must be re-checked on every visit, or a fix would take a day to arrive.
      { source: "/pos-sw.js", headers: [{ key: "Cache-Control", value: "no-cache, max-age=0" }] },
    ];
  },
  async redirects() {
    return [
      { source: "/owner/:path*", destination: "/admin/:path*", permanent: false },
      { source: "/cashier", destination: "/pos", permanent: false },
      { source: "/manager/hr", destination: "/manager/attendance", permanent: false },
    ];
  },
  async rewrites() {
    return {
      // Photos and clips are served from disk by src/app/media/[...path]/route.ts, so files added
      // after the build (admin uploads, new status clips, realistic photos) work under `next start`.
      // beforeFiles: these win over the public/ files Next indexed at startup, so every request
      // takes the same path.
      beforeFiles: [
        { source: "/uploads/:path*", destination: "/media/uploads/:path*" },
        { source: "/animations/:path*", destination: "/media/animations/:path*" },
      ],
    };
  },
};

export default nextConfig;
