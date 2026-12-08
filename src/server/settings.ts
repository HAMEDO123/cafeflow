import "server-only";
import { eq } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { settings } from "@/db/schema";

export type Bilingual = { ar: string; en: string };

/** Who runs the café, as payment companies (MEPS, HyperPay) want it shown on the site: terms, privacy, refund and contact pages. */
export type BusinessInfo = { legalName: Bilingual; address: Bilingual; registration: string; taxNumber: string; phone: string; email: string };
/** A delivery app the café sells through: on or off, and the share of each order it keeps (for the reports). */
export type DeliveryAppSetting = { enabled: boolean; commissionPct: number };
export type DeliveryAppsSetting = { talabat: DeliveryAppSetting; careem: DeliveryAppSetting };

export type AppSettings = {
  taxRate: number;
  taxInclusive: boolean;
  currency: string;
  defaultBranch: string;
  whatsapp: string;
  receiptHeader: Bilingual;
  receiptFooter: Bilingual;
  featuredSection: { nameAr: string; nameEn: string };
  business: BusinessInfo;
  deliveryApps: DeliveryAppsSetting;
};

const DEFAULTS: AppSettings = {
  taxRate: 8,
  taxInclusive: true,
  currency: "JOD",
  defaultBranch: "midtown",
  whatsapp: "0790000000",
  receiptHeader: { ar: "CafeFlow", en: "CafeFlow" },
  receiptFooter: { ar: "", en: "" },
  featuredSection: { nameAr: "خيرات الخريف", nameEn: "Autumn Menu" },
  business: { legalName: { ar: "", en: "" }, address: { ar: "", en: "" }, registration: "", taxNumber: "", phone: "", email: "" },
  deliveryApps: { talabat: { enabled: false, commissionPct: 0 }, careem: { enabled: false, commissionPct: 0 } },
};

const KEY_MAP: Record<string, keyof AppSettings> = {
  tax_rate: "taxRate",
  tax_inclusive: "taxInclusive",
  currency: "currency",
  default_branch: "defaultBranch",
  whatsapp: "whatsapp",
  receipt_header: "receiptHeader",
  receipt_footer: "receiptFooter",
  featured_section: "featuredSection",
  business: "business",
  delivery_apps: "deliveryApps",
};

const g = globalThis as unknown as { __cafeflowSettings?: { value: AppSettings; at: number } };
const TTL_MS = 30_000;

export async function getSettings(tx: DbOrTx = db): Promise<AppSettings> {
  const cached = g.__cafeflowSettings;
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const rows = await tx.select().from(settings);
  const value: AppSettings = { ...DEFAULTS };
  for (const row of rows) {
    const key = KEY_MAP[row.key];
    if (key) (value as Record<string, unknown>)[key] = row.value;
  }
  g.__cafeflowSettings = { value, at: Date.now() };
  return value;
}

/** Upsert one raw settings row (snake_case key) and drop the cache. */
export async function setSetting(key: string, value: unknown, tx: DbOrTx = db): Promise<void> {
  await tx
    .insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
  g.__cafeflowSettings = undefined;
}

export async function getRawSetting<T = unknown>(key: string): Promise<T | undefined> {
  const [row] = await db.select().from(settings).where(eq(settings.key, key));
  return row?.value as T | undefined;
}
