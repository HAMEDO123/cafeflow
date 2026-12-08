import { z } from "zod";
import { handle, readJson } from "@/server/http";
import { finishTestPayment } from "@/server/online-pay";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/pay/test/:id {ok}  (test mode only): the pretend payment company says paid or failed */
export const POST = handle(async (req, { params }: Ctx) => {
  const { ok } = await readJson(req, z.object({ ok: z.boolean() }));
  return finishTestPayment((await params).id, ok);
});
