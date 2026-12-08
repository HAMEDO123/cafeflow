import type { NextRequest } from "next/server";
import { z } from "zod";
import { PORTALS } from "@/lib/portals";
import { getSession } from "@/server/auth";
import { handle, readQuery } from "@/server/http";

/** GET /api/auth/me?app=admin|waiter|pos: {session} or {session: null} */
export const GET = handle(async (req: NextRequest) => {
  const { app } = readQuery(req, z.object({ app: z.enum(PORTALS) }));
  return { session: await getSession(app) };
});
