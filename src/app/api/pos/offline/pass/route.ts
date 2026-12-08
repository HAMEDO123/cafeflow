import type { NextRequest } from "next/server";
import { handle, staffActor } from "@/server/http";
import { issueOfflinePass } from "@/server/pos-offline";

/** GET /api/pos/offline/pass: the offline pass for my open counter shift, or {pass: null}. */
export const GET = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["pos"]);
  return { pass: await issueOfflinePass(actor) };
});
