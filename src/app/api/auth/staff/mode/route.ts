import { staffPinsOff } from "@/server/auth";
import { handle } from "@/server/http";

export const dynamic = "force-dynamic";

/** GET /api/auth/staff/mode: whether staff sign in without a PIN right now */
export const GET = handle(async () => ({ pinsOff: staffPinsOff() }));
