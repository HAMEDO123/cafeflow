import { handle } from "@/server/http";
import { getTableView } from "@/server/orders";
import { readGuest } from "@/server/table-session";

type Ctx = { params: Promise<{ token: string }> };

/** GET /api/t/:token  (public, table-scoped): table, branch, open order, open calls (or just `busy`) */
export const GET = handle(async (_req, { params }: Ctx) => {
  const { token } = await params;
  return getTableView(token, await readGuest(token));
});
