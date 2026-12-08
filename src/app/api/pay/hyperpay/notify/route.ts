import type { NextRequest } from "next/server";
import { handle } from "@/server/http";
import { hyperPayNotification } from "@/server/online-pay";

/**
 * POST /api/pay/hyperpay/notify  (HyperPay's servers): a payment notification, encrypted with the key
 * from HyperPay's dashboard (HYPERPAY_WEBHOOK_KEY). Off (404) until that key is set.
 */
export const POST = handle(async (req: NextRequest) => {
  const body = await req.text();
  if (body.length > 200_000) return new Response("too large", { status: 413 });
  return hyperPayNotification(body, req.headers.get("x-initialization-vector"), req.headers.get("x-authentication-tag"));
});
