import { saveMenuPhoto } from "@/server/admin-menu";
import { requireOwner } from "@/server/admin-auth";
import { invalid } from "@/server/errors";
import { handle } from "@/server/http";

export const runtime = "nodejs";

/** POST /api/admin/uploads (multipart, field "file")  (owner): saves a menu photo, returns {path} */
export const POST = handle(async (req) => {
  await requireOwner();
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || typeof file === "string") throw invalid("invalid_file", "Send an image in the 'file' field");
  return saveMenuPhoto(file);
});
