import type { NextRequest } from "next/server";
import { z } from "zod";
import { setBranchAvailability } from "@/server/branch-menu";
import { handle, intParam, readJson, staffActor } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH /api/manager/products/:id/availability {available}  (branch manager): on or off at their branch */
export const PATCH = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin"], ["manager"]);
  const { available } = await readJson(req, z.object({ available: z.boolean() }));
  await setBranchAvailability(actor, intParam((await params).id), available);
  return { ok: true };
});
