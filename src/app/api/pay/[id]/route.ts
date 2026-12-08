import { handle } from "@/server/http";
import { onlinePaymentView, refreshOnlinePayment } from "@/server/online-pay";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/pay/:id  (public, by its random id): where a guest's online payment stands (asks the company again while it is open) */
export const GET = handle(async (_req, { params }: Ctx) => {
  const { id } = await params;
  await refreshOnlinePayment(id);
  return onlinePaymentView(id);
});
