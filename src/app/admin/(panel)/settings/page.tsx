import { SettingsForm } from "@/components/admin/settings-form";
import { getSettings } from "@/server/settings";
import { requireOwnerPage } from "@/server/admin-auth";

export const dynamic = "force-dynamic";

export default async function AdminSettingsPage() {
  await requireOwnerPage();
  const s = await getSettings();
  return (
    <SettingsForm
      initial={{ taxRate: s.taxRate, whatsapp: s.whatsapp, receiptHeader: s.receiptHeader, receiptFooter: s.receiptFooter, featuredSection: s.featuredSection, business: s.business, deliveryApps: s.deliveryApps }}
    />
  );
}
