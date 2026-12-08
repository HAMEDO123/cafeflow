import type { NextRequest } from "next/server";
import { handle, readJson, staffActor } from "@/server/http";
import { setStatus } from "@/server/orders";
import { statusSchema } from "@/server/validation";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/orders/:id/status {status}  (staff) */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req);
  const { status, approval } = await readJson(req, statusSchema);
  return setStatus(actor, (await params).id, status, { approval });
});
