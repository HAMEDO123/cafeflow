import type { NextRequest } from "next/server";
import { assertFeedbackRate, feedbackContext, feedbackSchema, submitFeedback } from "@/server/feedback";
import { handle, readJson } from "@/server/http";

type Ctx = { params: Promise<{ code: string }> };

/** GET /api/feedback/:code  (public): the order to rate, and whether it was rated */
export const GET = handle(async (_req: NextRequest, { params }: Ctx) => feedbackContext((await params).code));

/** POST /api/feedback/:code {rating, issues, praise, comment, phone, callback}  (public): rate the order once */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const body = await readJson(req, feedbackSchema);
  assertFeedbackRate(req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null);
  return submitFeedback((await params).code, body);
});
