import type { NextRequest } from "next/server";
import { z } from "zod";
import { handle, readQuery, staffActor } from "@/server/http";
import { cashierReport } from "@/server/pos-reports";

const query = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** GET /api/pos/reports?date=YYYY-MM-DD: branch sales for the day + my open shift (cashier+). */
export const GET = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["pos"]);
  return cashierReport(actor, readQuery(req, query).date);
});
