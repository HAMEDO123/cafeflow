import type { NextRequest } from "next/server";
import { resolveFeedback, resolveSchema } from "@/server/feedback";
import { handle, intParam, readJson, staffActor } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/admin/feedback/:id {note?}  (owner, the branch's manager): followed up */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  const { note } = await readJson(req, resolveSchema);
  return resolveFeedback(actor, intParam((await params).id), note);
});
