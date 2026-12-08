import { StaffManager } from "@/components/admin/staff-manager";
import { publicOrigin, qrSvg } from "@/components/admin/qr";
import { PORTAL_PATH } from "@/lib/portals";
import { listStaff } from "@/server/admin-staff";
import { deviceBranch } from "@/server/device-branch";
import { getSession } from "@/server/auth";
import { listBranches } from "@/server/menu";
import { requireOwnerPage } from "@/server/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminStaffPage() {
  await requireOwnerPage();
  const [staff, branches, session] = await Promise.all([listStaff(), listBranches({ includeInactive: true, includeKitchen: true }), getSession("admin")]);
  // Devices in the branches need the public address, even when this page is opened on the server's PC.
  const origin = await publicOrigin();
  const devices = await Promise.all(
    branches
      .filter((b) => b.active && b.kind === "store")
      .map(async (b) => ({
        id: b.id,
        nameAr: b.nameAr,
        nameEn: b.nameEn,
        links: await Promise.all(
          (["pos", "waiter", "bar"] as const).map(async (portal) => {
            const url = `${origin}${PORTAL_PATH[portal]}/${b.slug}`;
            return { portal, url, svg: await qrSvg(url, 1) };
          }),
        ),
      })),
  );
  const mine = await deviceBranch();
  return (
    <StaffManager
      devices={devices}
      pinned={mine && { nameAr: mine.nameAr, nameEn: mine.nameEn }}
      meId={session?.staffId ?? 0}
      staff={staff.map((s) => ({ ...s, createdAt: s.createdAt.toISOString() }))}
      branches={branches.map((b) => ({ id: b.id, nameAr: b.nameAr, nameEn: b.nameEn, active: b.active, kind: b.kind }))}
    />
  );
}
