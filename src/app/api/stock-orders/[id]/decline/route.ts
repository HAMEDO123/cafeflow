import type { NextRequest } from "next/server";
import { z } from "zod";
import { handle, intParam, readJson, staffActor } from "@/server/http";
import { declineStockOrder } from "@/server/stock-orders";

type Ctx = { params: Promise<{ id: string }> };
const body = z.object({ reply: z.string().trim().min(1).max(300) });

/** POST /api/stock-orders/:id/decline {reply}  (the central bakery): can't send it, and why */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["stock"], ["kitchen"]);
  return declineStockOrder(actor, intParam((await params).id), (await readJson(req, body)).reply);
});
