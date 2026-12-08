import { createCall } from "@/server/calls";
import { handle, readJson } from "@/server/http";
import { readGuest } from "@/server/table-session";
import { callSchema } from "@/server/validation";

type Ctx = { params: Promise<{ token: string }> };

/** POST /api/t/:token/call {kind: "waiter"|"bill"}  (public) */
export const POST = handle(async (req, { params }: Ctx) => {
  const { kind } = await readJson(req, callSchema);
  const { token } = await params;
  const { call, created } = await createCall(token, kind, await readGuest(token));
  return { id: call.id, kind: call.kind, status: call.status, createdAt: call.createdAt, created };
});
