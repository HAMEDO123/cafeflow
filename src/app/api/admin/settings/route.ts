import { settingsPatchSchema, updateSettings } from "@/server/admin-settings";
import { requireOwner } from "@/server/admin-auth";
import { handle, readJson } from "@/server/http";
import { getSettings } from "@/server/settings";

/** GET /api/admin/settings  (owner) */
export const GET = handle(async () => {
  await requireOwner();
  return getSettings();
});

/** PUT /api/admin/settings {taxRate?, whatsapp?, receiptHeader?, receiptFooter?, featuredSection?}  (owner) */
export const PUT = handle(async (req) => {
  await requireOwner();
  return updateSettings(await readJson(req, settingsPatchSchema));
});
