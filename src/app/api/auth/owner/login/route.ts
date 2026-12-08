import { loginOwner } from "@/server/auth";
import { handle, readJson } from "@/server/http";
import { ownerLoginSchema } from "@/server/validation";

/** POST /api/auth/owner/login {email, password}: sets the cafeflow_admin cookie */
export const POST = handle(async (req) => {
  const { email, password } = await readJson(req, ownerLoginSchema);
  return loginOwner(email, password);
});
