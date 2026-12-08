import type { NextRequest } from "next/server";
import { handle, staffActor } from "@/server/http";
import { clearTable } from "@/server/orders";
import { invalid } from "@/server/errors";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/tables/:id/clear  (staff): guests left; close the paid order and free the table's QR */
export const POST = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req);
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) throw invalid("invalid_input", "Bad table id");
  return clearTable(actor, id);
});
