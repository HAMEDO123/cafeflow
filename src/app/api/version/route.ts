import { buildId } from "@/server/build-id";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/version (public): the running build, so open screens know when a new version went live. */
export async function GET() {
  return Response.json({ v: await buildId() }, { headers: { "Cache-Control": "no-store" } });
}
