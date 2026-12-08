import "server-only";
import { z } from "zod";
import { db } from "@/db";
import { invalidateMenu } from "./menu";
import { getSettings, setSetting, type AppSettings } from "./settings";

/** Admin: the editable settings rows. Owner only (checked by the route handler). */

const bilingual = z.object({ ar: z.string().trim().max(500), en: z.string().trim().max(500) });

export const settingsPatchSchema = z.object({
  taxRate: z.number().min(0).max(50).optional(),
  whatsapp: z
    .string()
    .trim()
    .regex(/^\+?[\d ]{7,20}$/, "Phone number")
    .optional(),
  receiptHeader: bilingual.optional(),
  receiptFooter: bilingual.optional(),
  featuredSection: z.object({ nameAr: z.string().trim().min(1).max(60), nameEn: z.string().trim().min(1).max(60) }).optional(),
  business: z
    .object({
      legalName: z.object({ ar: z.string().trim().max(120), en: z.string().trim().max(120) }),
      address: z.object({ ar: z.string().trim().max(300), en: z.string().trim().max(300) }),
      registration: z.string().trim().max(40),
      taxNumber: z.string().trim().max(40),
      phone: z.string().trim().max(30).regex(/^(\+?[\d ]{7,20})?$/, "Phone number"),
      email: z.union([z.literal(""), z.string().trim().email().max(120)]),
    })
    .optional(),
  deliveryApps: z
    .object({
      talabat: z.object({ enabled: z.boolean(), commissionPct: z.number().min(0).max(60) }),
      careem: z.object({ enabled: z.boolean(), commissionPct: z.number().min(0).max(60) }),
    })
    .optional(),
});
export type SettingsPatch = z.infer<typeof settingsPatchSchema>;

const KEYS: Record<keyof SettingsPatch, string> = {
  taxRate: "tax_rate",
  whatsapp: "whatsapp",
  receiptHeader: "receipt_header",
  receiptFooter: "receipt_footer",
  featuredSection: "featured_section",
  business: "business",
  deliveryApps: "delivery_apps",
};

export async function updateSettings(patch: SettingsPatch): Promise<AppSettings> {
  await db.transaction(async (tx) => {
    for (const [field, key] of Object.entries(KEYS) as [keyof SettingsPatch, string][]) {
      const value = patch[field];
      if (value === undefined) continue;
      await setSetting(key, field === "whatsapp" ? String(value).replace(/\s+/g, "") : value, tx);
    }
  });
  // setSetting cleared the cache inside the transaction; clear again after commit so a read
  // that raced the transaction can't keep stale values for the cache TTL.
  (globalThis as { __cafeflowSettings?: unknown }).__cafeflowSettings = undefined;
  if (patch.featuredSection) invalidateMenu();
  return getSettings();
}
