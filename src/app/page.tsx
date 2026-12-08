import type { Metadata } from "next";
import { headers } from "next/headers";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { tables } from "@/db/schema";
import { Launcher, type LauncherTable } from "@/components/launcher/launcher";
import { getDefaultBranch } from "@/server/menu";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { absolute: "CafeFlow" }, robots: { index: false } };

/**
 * The portals page. Guests never need it (their QR opens /t/<token>). The sample table link is
 * shown on this PC only: its token would let anyone on the internet order at that table.
 */
export default async function Home() {
  let table: LauncherTable | null = null;
  let dbOk = true;
  try {
    const branch = await getDefaultBranch();
    const [row] = await db
      .select({ label: tables.label, token: tables.token })
      .from(tables)
      .where(and(eq(tables.branchId, branch.id), eq(tables.active, true)))
      .orderBy(asc(tables.sort), asc(tables.id))
      .limit(1);
    if (row && (await isThisPc())) table = { ...row, branchAr: branch.nameAr, branchEn: branch.nameEn };
  } catch (err) {
    console.warn("[launcher] database unavailable", (err as Error).message);
    dbOk = false;
  }
  return <Launcher table={table} dbOk={dbOk} />;
}

async function isThisPc(): Promise<boolean> {
  const h = await headers();
  if (h.get("cf-connecting-ip") || h.get("cf-ray") || h.get("x-forwarded-for")?.split(",").some((ip) => !/^(::1|127\.|::ffff:127\.)/.test(ip.trim()))) return false;
  return /^(localhost|127\.0\.0\.1)(:|$)/.test(h.get("host") ?? "");
}
