import { handle, readJson } from "@/server/http";
import { once } from "@/server/once";
import { placeQrOrder } from "@/server/orders";
import { readGuest, writeGuest } from "@/server/table-session";
import { qrOrderSchema } from "@/server/validation";

type Ctx = { params: Promise<{ token: string }> };

/** POST /api/t/:token/order {items, note}  (public): new order, or a new round on the open one */
export const POST = handle(async (req, { params }: Ctx) => {
  const body = await readJson(req, qrOrderSchema);
  const { token } = await params;
  const guest = await readGuest(token);
  const { session, ...result } = await once(`qr:${token}`, body.requestId, () => placeQrOrder({ token, items: body.items, note: body.note, guest, guestName: body.guestName }));
  await writeGuest(req, token, session); // this phone now holds the table
  return result;
});
