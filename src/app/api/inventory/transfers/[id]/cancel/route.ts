import type { NextRequest } from "next/server";
import { handle, intParam, staffActor } from "@/server/http";
import { cancelTransfer } from "@/server/stock-ops";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/inventory/transfers/:id/cancel  (sending site; only while in transit) */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["stock", "admin"]);
  return cancelTransfer(actor, intParam((await params).id));
});
