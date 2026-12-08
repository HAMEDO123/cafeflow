import { getPool } from "@/db";
import { buildId as readBuildId } from "@/server/build-id";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/health: used by start-cafeflow.bat (scripts/cafeflow.mjs) to tell whether the CafeFlow
 * server on port 3410 is up, in production mode, on the current build, and can reach Postgres.
 * 200 when the database answers, 503 when it doesn't (the server itself keeps running and
 * reconnects by itself once Postgres is back).
 */
export async function GET(req: Request) {
  const buildId = await readBuildId();
  let db = false;
  try {
    await getPool().query("select 1");
    db = true;
  } catch {
    db = false;
  }
  const body = { ok: db, app: "cafeflow", mode: process.env.NODE_ENV, buildId, db, pid: process.pid, uptime: Math.round(process.uptime()) };
  // Visitors from the internet only learn whether it is up.
  const outside = req.headers.has("cf-connecting-ip") || req.headers.has("cf-ray");
  return Response.json(outside ? { ok: db } : body, { status: db ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
