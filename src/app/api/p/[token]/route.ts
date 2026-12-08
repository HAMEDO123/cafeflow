import { driveGuest, pickupBranch } from "@/server/drive";
import { handle } from "@/server/http";
import { getPickupView } from "@/server/orders";

type Ctx = { params: Promise<{ token: string }> };

/** GET /api/p/:token  (public): branch, taking orders or not, this phone's order. Gives a new phone its id. */
export const GET = handle(async (req, { params }: Ctx) => {
  const { token } = await params;
  const branch = await pickupBranch(token);
  return getPickupView(token, await driveGuest(req, branch.id));
});
