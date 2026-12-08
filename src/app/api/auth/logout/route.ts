import { z } from "zod";
import { PORTALS } from "@/lib/portals";
import { logout } from "@/server/auth";
import { handle, readJson } from "@/server/http";

/** POST /api/auth/logout {app: "admin"|"waiter"|"pos"} */
export const POST = handle(async (req) => {
  const { app } = await readJson(req, z.object({ app: z.enum(PORTALS) }));
  await logout(app);
  return { ok: true };
});
