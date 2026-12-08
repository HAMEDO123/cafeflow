import "server-only";
import { createDecipheriv } from "node:crypto";

/**
 * HyperPay (the OPPWA platform), the card / Apple Pay company guests pay through from the menu.
 *
 * Set up in .env.local (the café gets these from HyperPay when its merchant account opens):
 *   ONLINE_PAY_PROVIDER=hyperpay
 *   HYPERPAY_ENTITY_ID=…        the "entity" for card payments
 *   HYPERPAY_ACCESS_TOKEN=…     the API token (secret)
 *   HYPERPAY_MODE=live          leave out for HyperPay's test system (test cards, no real money)
 *   HYPERPAY_BRANDS=VISA MASTER which cards the payment form offers (APPLEPAY needs its own setup)
 *   HYPERPAY_WEBHOOK_KEY=…      optional: the key HyperPay gives for payment notifications
 *
 * Flow (HyperPay's "COPYandPAY"): the server opens a checkout for the exact amount, the guest types
 * the card into HyperPay's own form on /pay/card/:id (the card never touches this server), HyperPay
 * sends the guest back to /pay/card/:id/done, and the server asks HyperPay how it went. The
 * notification (webhook) covers a guest who closes the page right after paying.
 */
export type HyperPayConfig = { base: string; entityId: string; token: string; brands: string; webhookKey: string | null; live: boolean };

export function hyperPayConfig(): HyperPayConfig | null {
  const entityId = process.env.HYPERPAY_ENTITY_ID?.trim();
  const token = process.env.HYPERPAY_ACCESS_TOKEN?.trim();
  if (!entityId || !token) return null;
  const live = (process.env.HYPERPAY_MODE ?? "").trim().toLowerCase() === "live";
  const brands = (process.env.HYPERPAY_BRANDS ?? "").trim().replace(/[^A-Z_ ]/gi, "").toUpperCase() || "VISA MASTER";
  return { base: live ? "https://eu-prod.oppwa.com" : "https://eu-test.oppwa.com", entityId, token, brands, webhookKey: process.env.HYPERPAY_WEBHOOK_KEY?.trim() || null, live };
}

/** HyperPay takes amounts with two decimals, so payments are whole 10 fils. */
export const HYPERPAY_STEP = 10;
export const toAmount = (fils: number) => (fils / 1000).toFixed(2);
export const fromAmount = (amount: string) => Math.round(Number(amount) * 1000);

export type PayOutcome = "paid" | "pending" | "failed";

/** What a HyperPay result code means (its published code groups). */
export function outcomeOf(code: string): PayOutcome {
  // Charged; the 000.400.0xx / 000.400.100 group is charged too, only flagged for a look in the dashboard.
  if (/^(000\.000\.|000\.100\.1|000\.[36]|000\.400\.0[^3]|000\.400\.100)/.test(code)) return "paid";
  // Checkout open and not paid yet, or the bank still deciding.
  if (/^(000\.200|800\.400\.5|100\.400\.500)/.test(code)) return "pending";
  return "failed";
}

type ResultBody = { id?: string; ndc?: string; amount?: string; currency?: string; merchantTransactionId?: string; result?: { code?: string; description?: string } };

async function call(cfg: HyperPayConfig, path: string, body?: URLSearchParams): Promise<ResultBody> {
  const res = await fetch(cfg.base + path, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${cfg.token}`, ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
    body,
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as ResultBody | null;
  if (!json?.result?.code) throw new Error(`HyperPay answered ${res.status} without a result`);
  return json;
}

/** Opens a checkout for `fils` (a whole 10 fils); `ref` is our payment id, kept as HyperPay's merchantTransactionId. */
export async function createCheckout(cfg: HyperPayConfig, fils: number, ref: string): Promise<string> {
  if (fils <= 0 || fils % HYPERPAY_STEP !== 0) throw new Error(`HyperPay amount must be whole 10 fils, got ${fils}`);
  const body = new URLSearchParams({ entityId: cfg.entityId, amount: toAmount(fils), currency: "JOD", paymentType: "DB", merchantTransactionId: ref });
  const res = await call(cfg, "/v1/checkouts", body);
  if (!/^000\.200\./.test(res.result!.code!) || !res.id) throw new Error(`HyperPay refused the checkout: ${res.result!.code} ${res.result!.description ?? ""}`);
  return res.id;
}

export type HyperPayStatus = { outcome: PayOutcome; code: string; paymentId: string | null; fils: number | null; currency: string | null; ref: string | null };

function statusOf(res: ResultBody, paymentId: string | null): HyperPayStatus {
  const code = res.result?.code ?? "";
  return { outcome: outcomeOf(code), code, paymentId, fils: res.amount ? fromAmount(res.amount) : null, currency: res.currency ?? null, ref: res.merchantTransactionId ?? null };
}

/** How the checkout went: asked after the guest comes back (and when the menu checks again). */
export async function checkoutStatus(cfg: HyperPayConfig, checkoutId: string): Promise<HyperPayStatus> {
  const res = await call(cfg, `/v1/checkouts/${encodeURIComponent(checkoutId)}/payment?entityId=${encodeURIComponent(cfg.entityId)}`);
  // While nothing is paid the answer carries no payment, only the checkout id (ndc).
  return statusOf(res, res.id && res.id !== checkoutId ? res.id : null);
}

/** The address of HyperPay's payment form script for one checkout. */
export const widgetScriptUrl = (cfg: HyperPayConfig, checkoutId: string) => `${cfg.base}/v1/paymentWidgets.js?checkoutId=${encodeURIComponent(checkoutId)}`;

/**
 * A payment notification: HyperPay sends the body AES-256-GCM encrypted (hex) with the key from its
 * dashboard; the IV and tag come in headers. A body that doesn't open with our key is not from HyperPay.
 */
export function openNotification(keyHex: string, bodyHex: string, ivHex: string, tagHex: string): { type: string; payload: ResultBody & { ndc?: string } } {
  const decipher = createDecipheriv("aes-256-gcm", Buffer.from(keyHex, "hex"), Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const text = Buffer.concat([decipher.update(Buffer.from(bodyHex.trim(), "hex")), decipher.final()]).toString("utf8");
  return JSON.parse(text) as { type: string; payload: ResultBody };
}

/** The status inside a notification, in the same shape as checkoutStatus. */
export const notificationStatus = (payload: ResultBody) => statusOf(payload, payload.id ?? null);
