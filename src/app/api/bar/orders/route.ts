import type { NextRequest } from "next/server";
import { barBoard } from "@/server/bar";
import { handle, staffActor } from "@/server/http";

/** GET /api/bar/orders: what the barista of this branch has to make */
export const GET = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["bar"]);
  return barBoard(actor);
});
