import "server-only";
import { headers } from "next/headers";
import QRCode from "qrcode";

/** Public origin of this request (used for the URL inside table QR codes). */
export async function requestOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3410";
  // Local addresses (localhost, a LAN IP, *.local) are served over plain http by `next start`;
  // only a real domain (behind a proxy) is https.
  const local = /^(localhost|\[?::1\]?|\d{1,3}(\.\d{1,3}){3})(:\d+)?$/i.test(host) || /\.local(:\d+)?$/i.test(host);
  const proto = h.get("x-forwarded-proto") ?? (local ? "http" : "https");
  return `${proto}://${host}`;
}

/**
 * Origin for codes that are printed or opened on other devices: the public address, also when the
 * owner opens the page on the server's own PC or over the LAN.
 */
export async function publicOrigin(): Promise<string> {
  const here = await requestOrigin();
  return /\/\/(localhost|\[?::1|\d+\.\d+\.\d+\.\d+|[^/]*\.local(:|$))/i.test(here) ? (process.env.PUBLIC_HOST?.includes("://") ? process.env.PUBLIC_HOST : `https://${process.env.PUBLIC_HOST ?? "example.com"}`) : here;
}

export const driveUrl = (origin: string, token: string) => `${origin}/d/${token}`;
export const tableUrl = (origin: string, token: string) => `${origin}/t/${token}`;

/** QR code as an inline SVG string (black on white, quiet zone included). */
export async function qrSvg(text: string, margin = 1): Promise<string> {
  return QRCode.toString(text, { type: "svg", errorCorrectionLevel: "M", margin, color: { dark: "#000000", light: "#ffffff" } });
}
