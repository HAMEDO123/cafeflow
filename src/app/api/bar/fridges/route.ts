import type { NextRequest } from "next/server";
import { AppError } from "@/server/errors";
import { handle, staffActor } from "@/server/http";
import { fridgesView } from "@/server/stock-reports";

/** GET /api/bar/fridges: this branch's fridges with their last reading, so the barista can log temperatures */
export const GET = handle(async (req: NextRequest) => {
  const { session } = await staffActor(req, ["bar"]);
  if (session.branchId === null) throw new AppError("branch_required", 422, "A barista works at one branch");
  const cards = await fridgesView(session.branchId);
  return cards.filter((c) => c.cold).map(({ id, nameAr, nameEn, tempMin, tempMax, last, state, alert }) => ({ id, nameAr, nameEn, tempMin, tempMax, last, state, alert }));
});
