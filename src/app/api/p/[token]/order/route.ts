import { assertDriveRate, driveGuest, pickupBranch } from "@/server/drive";
import { handle, readJson } from "@/server/http";
import { once } from "@/server/once";
import { placePickupOrder } from "@/server/orders";
import { pickupOrderSchema } from "@/server/validation";

type Ctx = { params: Promise<{ token: string }> };

/** POST /api/p/:token/order {items, note, guestName}  (public): order ahead, or add to this phone's open order */
export const POST = handle(async (req, { params }: Ctx) => {
  const body = await readJson(req, pickupOrderSchema);
  const { token } = await params;
  const branch = await pickupBranch(token);
  const guest = await driveGuest(req, branch.id);
  return once(`pickup:${branch.id}:${guest}`, body.requestId, async () => {
    assertDriveRate(req, branch.id);
    return placePickupOrder({ token, guest, items: body.items, note: body.note, guestName: body.guestName });
  });
});
