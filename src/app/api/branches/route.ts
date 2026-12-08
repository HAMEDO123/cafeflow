import { handle } from "@/server/http";
import { listBranches } from "@/server/menu";

/** GET /api/branches  (public) */
export const GET = handle(async () => {
  const rows = await listBranches();
  return rows.map(({ id, slug, nameAr, nameEn, address }) => ({ id, slug, nameAr, nameEn, address }));
});
