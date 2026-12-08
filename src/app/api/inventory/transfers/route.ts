import type { NextRequest } from "next/server";
import { z } from "zod";
import { blindSession, branchFor, handle, readJson, readQuery, staffActor } from "@/server/http";
import { createTransfer } from "@/server/stock-ops";
import { listTransfers } from "@/server/stock-reports";
import { siteFor, transferSchema } from "@/server/stock-validation";

const query = z.object({ status: z.enum(["sent", "received", "cancelled"]).optional(), direction: z.enum(["in", "out", "any"]).optional(), all: z.literal("1").optional() }).passthrough();

/** GET /api/inventory/transfers?status=&direction=in|out|any[&branch=<id>|&all=1] */
export const GET = handle(async (req: NextRequest) => {
  const { session } = await staffActor(req, ["admin"]);
  const q = readQuery(req, query);
  const branchId = q.all && session.branchId === null ? null : branchFor(session, req);
  return listTransfers({ branchId, status: q.status, direction: q.direction });
});

/** POST /api/inventory/transfers {fromBranchId?, toBranchId, note?, lines:[{itemId, qty}]}  (manager, kitchen, owner) */
export const POST = handle(async (req: NextRequest) => {
  const { actor, session } = await staffActor(req, ["stock", "admin"]);
  const body = await readJson(req, transferSchema);
  const out = await createTransfer(actor, { ...body, fromBranchId: siteFor(actor, body.fromBranchId) });
  // Counting staff get the shipment's number only (for its delivery slip), never the quantities.
  return blindSession(session) ? { ok: true, id: out.id } : out;
});
