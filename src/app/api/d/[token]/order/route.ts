import { assertDriveRate, driveBranch, driveGuest } from "@/server/drive";
import { handle, readJson } from "@/server/http";
import { once } from "@/server/once";
import { placeDriveOrder } from "@/server/orders";
import { driveOrderSchema } from "@/server/validation";

type Ctx = { params: Promise<{ token: string }> };

/** POST /api/d/:token/order {items, note, carInfo}  (public): a new number, or more on this phone's open order */
export const POST = handle(async (req, { params }: Ctx) => {
  const body = await readJson(req, driveOrderSchema);
  const { token } = await params;
  const branch = await driveBranch(token);
  const guest = await driveGuest(req, branch.id);
  return once(`drive:${branch.id}:${guest}`, body.requestId, async () => {
    assertDriveRate(req, branch.id);
    return placeDriveOrder({ token, guest, items: body.items, note: body.note, carInfo: body.carInfo, guestName: body.guestName });
  });
});
