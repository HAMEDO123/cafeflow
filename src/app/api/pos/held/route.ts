import type { NextRequest } from "next/server";
import { handle, readJson, staffActor } from "@/server/http";
import { holdTicket, listHeld } from "@/server/pos-held";
import { holdSchema } from "@/server/pos-validation";

/** GET /api/pos/held: held tickets at my branch. */
export const GET = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["pos"]);
  return listHeld(actor);
});

/** POST /api/pos/held {label, payload, total, itemsCount}: park a ticket. */
export const POST = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["pos"]);
  return holdTicket(actor, await readJson(req, holdSchema));
});
