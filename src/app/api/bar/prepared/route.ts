import type { NextRequest } from "next/server";
import { preparedSchema } from "@/server/bar";
import { handle, readJson, staffActor } from "@/server/http";
import { markPrepared } from "@/server/orders";

/** POST /api/bar/prepared {orderId, itemIds, done}: the barista made them (or takes that back) */
export const POST = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["bar"]);
  const { orderId, itemIds, done } = await readJson(req, preparedSchema);
  return markPrepared(actor, orderId, itemIds, done);
});
