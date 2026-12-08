import { driveBranch, driveGuest } from "@/server/drive";
import { handle } from "@/server/http";
import { getDriveView } from "@/server/orders";

type Ctx = { params: Promise<{ token: string }> };

/** GET /api/d/:token  (public): branch, open or closed, this phone's order. Gives a new phone its id. */
export const GET = handle(async (req, { params }: Ctx) => {
  const { token } = await params;
  const branch = await driveBranch(token);
  return getDriveView(token, await driveGuest(req, branch.id));
});
