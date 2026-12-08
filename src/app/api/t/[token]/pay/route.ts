import { z } from "zod";
import { handle, readJson } from "@/server/http";
import { startTablePayment } from "@/server/online-pay";
import { readGuest } from "@/server/table-session";

type Ctx = { params: Promise<{ token: string }> };

const schema = z.object({ tip: z.number().int().min(0).default(0) });

/** POST /api/t/:token/pay {tip}  (public, the phone holding the table): start paying the bill; answers {id, url} */
export const POST = handle(async (req, { params }: Ctx) => {
  const { token } = await params;
  const { tip } = await readJson(req, schema);
  return startTablePayment(token, await readGuest(token), tip);
});
