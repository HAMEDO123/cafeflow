import { handleIclock } from "@/server/attendance-device";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ path: string[] }> };

/** Attendance devices (ZKTeco ADMS push) call /iclock/*; see src/server/attendance-device.ts. */
async function run(req: Request, { params }: Ctx): Promise<Response> {
  try {
    return await handleIclock(req, (await params).path);
  } catch (err) {
    console.error("[iclock]", err);
    return new Response("ERROR", { status: 500 });
  }
}
export const GET = run;
export const POST = run;
