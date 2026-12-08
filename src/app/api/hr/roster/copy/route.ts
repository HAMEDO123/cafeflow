import { copyWeek, copyWeekSchema } from "@/server/hr";
import { handle, readJson, staffActor } from "@/server/http";

/** POST /api/hr/roster/copy {branchId, weekStart, weeks} */
export const POST = handle(async (req) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  return copyWeek(actor, await readJson(req, copyWeekSchema));
});
