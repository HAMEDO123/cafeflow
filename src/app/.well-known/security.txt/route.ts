import { getSettings } from "@/server/settings";

export const dynamic = "force-dynamic";

/**
 * GET /.well-known/security.txt  (RFC 9116): where to report a security problem with this site.
 * Uses the business email from Settings; without one, the WhatsApp number's page.
 */
export async function GET(req: Request) {
  const s = await getSettings();
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "example.com";
  const proto = req.headers.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const origin = `${proto}://${host}`;
  const contacts = [s.business.email && `mailto:${s.business.email}`, s.whatsapp && `https://wa.me/962${s.whatsapp.replace(/\D/g, "").replace(/^0/, "")}`].filter(Boolean);
  const expires = new Date(Date.now() + 180 * 86_400_000).toISOString();
  const body = [...contacts.map((c) => `Contact: ${c}`), `Expires: ${expires}`, "Preferred-Languages: ar, en", `Canonical: ${origin}/.well-known/security.txt`, `Policy: ${origin}/legal/privacy`, ""].join("\n");
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
