import { redirect } from "next/navigation";
import { PortalHeader } from "@/components/portal/portal-meta";
import { adminDict } from "@/i18n/dictionaries/admin";
import { getT } from "@/i18n/server";
import { getSession } from "@/server/auth";
import { LoginForm } from "./login-form";

/** /admin/login: the owner's portal (email + password). */
export default async function OwnerLoginPage() {
  if (await getSession("admin")) redirect("/admin");
  const t = await getT(adminDict);
  return (
    <main className="flex min-h-dvh flex-col">
      <PortalHeader portal="admin" />
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col px-5 pt-10 pb-16">
        <h1 className="text-[28px] leading-tight font-bold">{t("loginTitle")}</h1>
        <p className="mt-1.5 text-[15px] text-ink-2">{t("loginSubtitle")}</p>
        <div className="mt-6 rounded-sheet border border-line bg-sheet p-5">
          <LoginForm />
        </div>
      </div>
    </main>
  );
}
