import type { NextRequest } from "next/server";
import { z } from "zod";
import { blindSession, branchFor, handle, readJson, readQuery, staffActor } from "@/server/http";
import { submitCount } from "@/server/stock-ops";
import { listCounts } from "@/server/stock-reports";
import { countSchema, siteFor } from "@/server/stock-validation";

/** GET /api/inventory/counts?status=submitted|approved|rejected[&branch=<id>|&all=1] */
export const GET = handle(async (req: NextRequest) => {
  const { session } = await staffActor(req, ["admin"]);
  const q = readQuery(req, z.object({ status: z.enum(["submitted", "approved", "rejected"]).optional(), all: z.literal("1").optional() }).passthrough());
  return listCounts({ branchId: q.all && session.branchId === null ? null : branchFor(session, req), status: q.status });
});

/** POST /api/inventory/counts {branchId?, locationId, blind?, note?, lines:[{itemId, counted}]}  (any /stock role) */
export const POST = handle(async (req: NextRequest) => {
  const { actor, session } = await staffActor(req, ["stock", "admin"]);
  const body = await readJson(req, countSchema);
  const out = await submitCount(actor, { ...body, branchId: siteFor(actor, body.branchId) });
  return blindSession(session) ? { ok: true } : out;
});
