import type { NextRequest } from "next/server";
import { z } from "zod";
import { pick } from "@/i18n/config";
import { hrDict } from "@/i18n/dictionaries/hr";
import { getLocale, getT } from "@/i18n/server";
import { hm } from "@/lib/attendance-math";
import { jobLabel } from "@/lib/jobs";
import { attendance, hrScope } from "@/server/hr";
import { handle, readQuery, staffActor } from "@/server/http";
import { inventorySites } from "@/server/stock-reports";

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)));
const query = z.object({ from: day, to: day, branch: z.coerce.number().int().positive().optional(), app: z.string().optional() });

/** A cell Excel can't run as a formula. */
const cell = (v: string | number) => {
  const s = typeof v === "number" ? String(v) : /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${s.replace(/"/g, '""')}"`;
};

/** GET /api/hr/export?from&to[&branch]: the attendance report as a CSV that opens in Excel. */
export const GET = handle(async (req: NextRequest) => {
  const { actor } = await staffActor(req, ["admin"], ["owner", "manager"]);
  const q = readQuery(req, query);
  const [from, to] = q.from <= q.to ? [q.from, q.to] : [q.to, q.from];
  if (Date.parse(to) - Date.parse(from) > 366 * 86_400_000) return new Response("range too long", { status: 422 });
  const scope = hrScope(actor);
  const [t, locale, sites, rows] = await Promise.all([getT(hrDict), getLocale(), inventorySites(), attendance(scope ?? q.branch ?? null, from, to)]);
  const site = (id: number) => {
    const s = sites.find((x) => x.id === id);
    return s ? pick(s, "name", locale) : "";
  };
  const head = [t("employee"), t("branch"), t("jobTitle"), t("colScheduled"), t("colPresent"), t("colAbsent"), t("colLeave"), t("colLateDays"), t("colLateMin"), t("colEarlyMin"), t("colDeparture"), t("colWorked"), t("colOvertime"), t("colMissing"), t("colManual")];
  const lines = rows.map(({ employee: e, totals: x, manual }) => [e.name, site(e.branchId), jobLabel(t, e.jobTitle) ?? "", x.scheduled, x.present, x.absent, x.leave, x.lateDays, x.lateMin, x.earlyMin, hm(x.departureMin), hm(x.workedMin), hm(x.overtimeMin), x.missing, manual]);
  return new Response("\uFEFF" + [head, ...lines].map((l) => l.map(cell).join(",")).join("\r\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="attendance-${from}-${to}.csv"`, "Cache-Control": "no-store" },
  });
});
