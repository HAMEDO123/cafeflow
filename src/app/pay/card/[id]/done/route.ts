import type { NextRequest } from "next/server";
import { onlinePaymentView, refreshOnlinePayment } from "@/server/online-pay";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /pay/card/:id/done  where HyperPay sends the guest after the card form. Whatever the address
 * says, the server asks HyperPay itself how the payment went, then sends the guest back to the menu.
 */
export async function GET(req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  await refreshOnlinePayment(id, true);
  const view = await onlinePaymentView(id).catch(() => null);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? req.nextUrl.host;
  const proto = req.headers.get("x-forwarded-proto") ?? req.nextUrl.protocol.replace(":", "");
  const back = (path: string) => Response.redirect(`${proto}://${host}${path}`, 303);
  if (!view) return back("/menu");
  return back(`${view.returnPath}?${view.status === "failed" || view.status === "cancelled" ? "payfail=1" : `paid=${view.id}`}`);
}
