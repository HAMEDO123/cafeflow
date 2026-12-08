import { redirect } from "next/navigation";
import { StaffSignIn } from "@/components/ui/staff-sign-in";
import { getSession } from "@/server/auth";
import { inventorySites } from "@/server/stock-reports";

export const dynamic = "force-dynamic";

/** /manager/login: branch first, then name + PIN. */
export default async function ManagerLoginPage() {
  if (await getSession("manager")) redirect("/manager");
  const sites = (await inventorySites()).map((s) => ({ id: s.id, nameAr: s.nameAr, nameEn: s.nameEn, kind: s.kind }));
  return <StaffSignIn app="manager" sites={sites} />;
}
