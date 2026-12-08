import { loginStaffPin } from "@/server/auth";
import { handle, readJson } from "@/server/http";
import { staffLoginSchema } from "@/server/validation";

/** POST /api/auth/staff/login {app, name, pin, branchId?}: sets that portal's cookie */
export const POST = handle(async (req) => loginStaffPin(await readJson(req, staffLoginSchema)));
