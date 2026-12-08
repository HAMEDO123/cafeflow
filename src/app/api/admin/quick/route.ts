import type { NextRequest } from "next/server";
import { z } from "zod";
import { invalid } from "@/server/errors";
import { handle, readQuery, staffActor } from "@/server/http";
import { quickAnswer } from "@/server/pulse";

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)));
const query = z.object({ from: day, to: day, branch: z.coerce.number().int().positive().optional(), app: z.string().optional() });

/** GET /api/admin/quick?from&to[&branch]: sales of a period (a manager: of their branch) */
export const GET = handle(async (req: NextRequest) => {
  const { session } = await staffActor(req, ["admin"], ["owner", "manager"]);
  const q = readQuery(req, query);
  if (q.to < q.from || Date.parse(q.to) - Date.parse(q.from) > 92 * 86_400_000) throw invalid("invalid_input", "Bad range");
  return quickAnswer(session.branchId ?? q.branch ?? null, q.from, q.to);
});
