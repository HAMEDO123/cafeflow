"use client";

import { usePortal } from "@/components/portal/portal-context";
import { Settings2, Snowflake, Thermometer } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useState } from "react";
import { useAdminApi } from "@/components/admin/ui";
import { Button, Dialog, Textarea } from "@/components/ui";
import { invDict } from "@/i18n/dictionaries/inventory";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { fmtQty, timeAgo, type Unit } from "./format";
import { SiteChips, useLiveRefresh, type CatalogItem, type SiteOption } from "./shared";
import { MoveModal, WasteModal, type LocationRow } from "./stock-modals";

type Card = {
  id: number;
  nameAr: string;
  nameEn: string;
  type: "fridge" | "freezer" | "display" | "dry" | "bar";
  tempMin: number | null;
  tempMax: number | null;
  cold: boolean;
  last: { temp: number; at: string; outOfRange: boolean } | null;
  history: { temp: number; at: string; outOfRange: boolean }[];
  state: "ok" | "alert" | "missing" | "none";
  missingReading: boolean;
  alert: { id: number; temp: number; at: string } | null;
  fill: number;
  expiringSoon: number;
  contents: { batchId: number; itemId: number; nameAr: string; nameEn: string; baseUnit: Unit; qty: number; expiresOn: string | null; daysLeft: number | null; source: string; receivedAt: string }[];
};
type History = { id: number; temp: number; outOfRange: boolean; at: string; nameAr: string; nameEn: string; staff: string | null; min: number | null; max: number | null };
type Data = { cards: Card[]; history: History[]; catalog: CatalogItem[]; locations: LocationRow[] };

/** Wrapped in LTR isolates so "-18.6°" and "1° – 5°" read correctly inside Arabic text. */
const fmtT = (n: number) => `\u2066${n.toFixed(1)}°\u2069`;
const range = (min: number | null, max: number | null) => `\u2066${min}° – ${max}°\u2069`;

export function FridgesScreen({ site, sites, initialLoc, data }: { site: SiteOption; sites: SiteOption[]; initialLoc: number | null; data: Data }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { base, stream, portal } = usePortal();
  // The owner follows the fridges; the branch moves and throws away.
  const monitorOnly = portal === "admin";
  useLiveRefresh(stream, (e) => e.type.startsWith("stock."));
  const firstCold = data.cards.find((c) => c.state === "alert") ?? data.cards[0];
  const [sel, setSel] = useState<number | null>(initialLoc ?? firstCold?.id ?? null);
  const [resolving, setResolving] = useState<Card | null>(null);
  const [logging, setLogging] = useState(false);
  const [waste, setWaste] = useState<Card["contents"][number] | null>(null);
  const [move, setMove] = useState<Card["contents"][number] | null>(null);
  const cur = data.cards.find((c) => c.id === sel) ?? data.cards[0];
  const alerts = data.cards.filter((c) => c.alert);
  const missing = data.cards.filter((c) => c.missingReading && !c.alert);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[26px] leading-tight font-bold md:text-[28px]">{t("fridgesTitle", { site: pick(site, "name", locale) })}</h1>
          <p className="mt-0.5 text-[12px] text-ink-3">{t("fridgesHint")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`${base}/inventory?tab=locations&site=${site.id}`} className="flex h-10 items-center gap-2 rounded-full border border-line-strong bg-field-2 px-4 text-[13px] font-semibold hover:border-line-hover" data-action="locations-settings">
            <Settings2 className="size-4" aria-hidden />
            {t("locationsSettings")}
          </Link>
          {!monitorOnly && (
            <motion.button whileTap={{ scale: 0.96 }} type="button" onClick={() => setLogging(true)} className="h-10 rounded-full bg-action px-4 text-[13px] font-bold text-white hover:bg-action-hover" data-action="log-reading">
              {t("logReading")}
            </motion.button>
          )}
        </div>
      </div>
      <SiteChips sites={sites} value={site.id} />

      <AnimatePresence initial={false}>
        {alerts.map((c) => (
          <motion.div key={`a${c.alert!.id}`} initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={spring.sheet} className="relative flex flex-wrap items-center gap-3 overflow-hidden rounded-[14px] border border-danger/40 bg-danger-surface px-4 py-3" role="alert">
            <span className="inv-glow pointer-events-none absolute inset-0 rounded-[14px] border-2 border-danger" aria-hidden />
            <span className="inv-blink size-3 shrink-0 rounded-full bg-danger" aria-hidden />
            <span className="min-w-0 flex-1 text-[14px]">
              <b suppressHydrationWarning>{t("alertBanner", { name: pick(c, "name", locale), temp: fmtT(c.alert!.temp), range: range(c.tempMin, c.tempMax), since: timeAgo(c.alert!.at, t, locale) })}</b>
            </span>
            {/* The owner only watches: the branch fixes it and says what was done. */}
            {!monitorOnly && (
              <motion.button whileTap={{ scale: 0.96 }} type="button" onClick={() => setResolving(c)} className="relative h-10 rounded-full border border-danger/50 bg-danger-surface-2 px-3.5 text-[12px] font-semibold">
                {t("resolve")}
              </motion.button>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
      {missing.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-[14px] border border-warning/40 bg-warning-soft px-4 py-2.5 text-[13px] text-warning">
          <Thermometer className="size-4" aria-hidden />
          {t("missingReading")}: {missing.map((c) => pick(c, "name", locale)).join(" · ")}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {data.cards.map((c, i) => {
          const bad = c.state === "alert" || (c.last?.outOfRange ?? false);
          const active = c.id === cur?.id;
          const span = c.cold ? Number(c.tempMax) - Number(c.tempMin) + 4 : 1;
          return (
            <motion.button
              key={c.id}
              type="button"
              onClick={() => setSel(c.id)}
              aria-pressed={active}
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              whileHover={{ y: -2 }}
              transition={{ ...spring.sheet, delay: i * 0.06 }}
              className={cn("flex flex-col items-start gap-2 rounded-[18px] border p-4 text-start transition-colors", active ? "bg-surface" : "bg-sheet", bad ? "border-danger/50" : active ? "border-season" : "border-line")}
            >
              <span className="flex w-full items-center justify-between gap-2">
                <span className="truncate text-[14px] font-bold">{pick(c, "name", locale)}</span>
                {c.cold ? (
                  <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", c.state === "alert" ? "bg-danger-soft text-danger-ink" : c.state === "missing" ? "bg-warning-soft text-warning" : "bg-action-soft text-success-ink")}>
                    {c.state === "alert" ? t("stateAlert") : c.state === "missing" ? t("stateMissing") : t("stateOk")}
                  </span>
                ) : (
                  <span className="shrink-0 text-[11px] text-ink-4">{t(`lt_${c.type}`)}</span>
                )}
              </span>
              {c.cold ? (
                <>
                  <span className={cn("tabular text-[40px] leading-[1.1] font-bold tracking-tight transition-colors", bad ? "text-danger-ink" : "text-ink")} dir="ltr">
                    {c.last ? fmtT(c.last.temp) : "—"}
                  </span>
                  <span className="text-[11px] text-ink-4">
                    <bdi>{t("allowed", { range: range(c.tempMin, c.tempMax) })}</bdi>
                  </span>
                  <span className="flex h-[34px] w-full items-end gap-[3px]" dir="ltr" aria-hidden>
                    {Array.from({ length: 12 }, (_, k) => c.history[c.history.length - 12 + k]).map((h, k) => {
                      if (!h) return <span key={k} className="h-1 flex-1 rounded-[3px] bg-control" />;
                      const hgt = Math.max(4, Math.min(34, ((h.temp - Number(c.tempMin) + 2) / span) * 34));
                      return <motion.span key={k} className={cn("block flex-1 origin-bottom rounded-[3px]", h.outOfRange ? "bg-danger" : "bg-[#2f6f4c]")} style={{ height: hgt }} initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ delay: 0.2 + k * 0.03, type: "spring", stiffness: 220, damping: 18 }} />;
                    })}
                  </span>
                </>
              ) : (
                <span className="flex h-[103px] items-center text-ink-4">
                  <Snowflake className="size-8 opacity-0" aria-hidden />
                  <span className="text-[32px] font-bold text-ink-3">{c.contents.length}</span>
                  <span className="ms-2 text-[12px]">{t("items")}</span>
                </span>
              )}
              <span className="flex w-full flex-col gap-1">
                <span className="flex justify-between text-[11px] text-ink-4">
                  <span>{t("fill")}</span>
                  <span className="tabular">{Math.round(c.fill * 100)}%</span>
                </span>
                <span className="block h-1.5 overflow-hidden rounded-full bg-control">
                  <motion.span className="block h-full origin-left rounded-full bg-ink-4 rtl:origin-right" initial={{ scaleX: 0 }} animate={{ scaleX: c.fill }} transition={{ type: "spring", stiffness: 120, damping: 20 }} />
                </span>
              </span>
              <span className="text-[12px] text-season-ink">{c.expiringSoon ? t("expiringCount", { n: c.expiringSoon }) : t("expiringNone")}</span>
            </motion.button>
          );
        })}
      </div>

      {cur && (
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
          <section className="overflow-hidden rounded-tile border border-line bg-sheet">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3.5">
              <p className="text-[15px] font-bold">{t("contentsOf", { name: pick(cur, "name", locale) })}</p>
              <p className="text-[12px] text-ink-3">{t("sortedByExpiry")}</p>
            </div>
            {cur.contents.length === 0 && <p className="px-4 py-8 text-center text-ink-3">{t("empty")}</p>}
            <AnimatePresence initial={false}>
              {cur.contents.slice(0, 60).map((b, k) => {
                const d = b.daysLeft;
                const tone = d === null ? "neutral" : d < 0 || d === 0 ? "danger" : d === 1 ? "warning" : "ok";
                const label = d === null ? "—" : d < 0 ? t("expiredAgo", { n: -d }) : d === 0 ? t("expiresToday") : d === 1 ? t("expiresTomorrow") : t("daysLeft", { n: d });
                return (
                  <motion.div key={b.batchId} layout initial={{ opacity: 0, x: locale === "ar" ? 16 : -16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ type: "spring", stiffness: 320, damping: 30, delay: Math.min(k, 12) * 0.05 }} className="flex items-center gap-3 border-b border-line px-4 py-3">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-semibold">{pick(b, "name", locale)}</span>
                      <span className="block truncate text-[11px] text-ink-4">{batchSource(b, t, locale)}</span>
                    </span>
                    <bdi className={cn("min-w-[84px] text-[14px] font-bold", b.qty < 0 && "text-danger-ink")}>{fmtQty(b.qty, b.baseUnit, t)}</bdi>
                    <span className={cn("hidden min-w-[100px] rounded-full px-2.5 py-1 text-center text-[12px] font-semibold sm:block", tone === "danger" ? "bg-danger-soft text-danger-ink" : tone === "warning" ? "bg-warning-soft text-warning" : tone === "ok" ? "bg-action-soft text-success-ink" : "bg-control text-ink-3")}>{label}</span>
                    {b.qty > 0 && !monitorOnly && (
                      <motion.button whileTap={{ scale: 0.95 }} type="button" onClick={() => (d !== null && d <= 0 ? setWaste(b) : setMove(b))} className={cn("h-9 shrink-0 rounded-full border px-3 text-[12px]", d !== null && d <= 0 ? "border-danger/50 text-danger-ink" : "border-line-strong bg-field-2")}>
                        {d !== null && d <= 0 ? t("wasteIt") : t("move")}
                      </motion.button>
                    )}
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </section>
          {/* The log is only as tall as it needs (at most the screen), stays in view beside the contents, and scrolls inside. */}
          <section className="flex max-h-[520px] flex-col self-start overflow-hidden rounded-tile border border-line bg-sheet lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)]" data-temp-log>
            <p className="border-b border-line px-4 py-3.5 text-[15px] font-bold">{t("tempLog")}</p>
            {data.history.length === 0 && <p className="px-4 py-8 text-center text-ink-3">{t("noReadings")}</p>}
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div>
                {data.history.map((h) => (
                  <div key={h.id} className="flex items-center gap-3 border-b border-line px-4 py-2.5 text-[13px]">
                    <span className={cn("size-2 shrink-0 rounded-full", h.outOfRange ? "bg-danger" : "bg-action")} aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{pick(h, "name", locale)}</span>
                    <span className={cn("tabular font-bold", h.outOfRange && "text-danger-ink")} dir="ltr">
                      {fmtT(h.temp)}
                    </span>
                    <span className="w-28 shrink-0 text-end text-[11px] leading-tight text-ink-4">
                      <span className="block truncate" suppressHydrationWarning>{timeAgo(h.at, t, locale)}</span>
                      {h.staff && <span className="block truncate text-ink-3">{h.staff}</span>}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      )}

      {resolving && <ResolveDialog card={resolving} onClose={() => setResolving(null)} />}
      {logging && <LogTempDialog cards={data.cards.filter((c) => c.cold)} initial={cur?.cold ? cur.id : null} onClose={() => setLogging(false)} />}
      {waste && <WasteModal open onClose={() => setWaste(null)} siteId={site.id} sites={[site]} catalog={data.catalog} locations={data.locations} preset={{ itemId: waste.itemId, batchId: waste.batchId, qty: waste.qty }} />}
      {move && cur && <MoveModal open onClose={() => setMove(null)} batch={{ ...move, locationId: cur.id, branchId: site.id }} locations={data.locations} />}
    </div>
  );
}

function batchSource(b: Card["contents"][number], t: ReturnType<typeof useT<keyof (typeof invDict)["ar"]>>, locale: "ar" | "en") {
  const day = new Intl.DateTimeFormat(locale === "ar" ? "ar-JO-u-nu-latn" : "en-GB", { day: "numeric", month: "numeric", timeZone: "Asia/Amman" }).format(new Date(b.receivedAt));
  const src = b.source === "receipt" ? t("mv_receive") : b.source === "transfer" ? t("mv_transfer_in") : b.source === "production" ? t("mv_production_in") : b.source === "deficit" ? t("negative") : t("mvOpening");
  return `${locale === "ar" ? "دفعة" : "Batch"} ${day} · ${src}`;
}

function ResolveDialog({ card, onClose }: { card: Card; onClose: () => void }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useAdminApi();
  const [note, setNote] = useState("");
  const save = async () => {
    if (await call(`/api/inventory/alerts/${card.alert!.id}/resolve`, { body: { note }, success: t("resolved") })) onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${t("resolveTitle")} · ${pick(card, "name", locale)}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} className="flex-1">
            {t("cancel")}
          </Button>
          <Button onClick={save} loading={busy} disabled={!note.trim()} className="flex-1">
            {t("resolve")}
          </Button>
        </>
      }
    >
      <Textarea label={t("note")} placeholder={t("resolvePlaceholder")} value={note} onChange={(e) => setNote(e.target.value)} rows={3} autoFocus />
    </Dialog>
  );
}

/** Quick manual reading with a big number and an instant in/out-of-range indicator. */
export function LogTempDialog({ cards, initial, onClose }: { cards: Pick<Card, "id" | "nameAr" | "nameEn" | "tempMin" | "tempMax">[]; initial: number | null; onClose: () => void }) {
  const t = useT(invDict);
  const { locale } = useLocale();
  const { call, busy } = useAdminApi();
  const [loc, setLoc] = useState<number | null>(initial ?? cards[0]?.id ?? null);
  const [v, setV] = useState("");
  const c = cards.find((x) => x.id === loc);
  const n = Number(v.replace(",", "."));
  const has = v.trim() !== "" && Number.isFinite(n);
  const ok = has && c ? n >= Number(c.tempMin) && n <= Number(c.tempMax) : null;
  const save = async () => {
    const out = await call<{ outOfRange: boolean }>("/api/inventory/temps", { body: { locationId: loc, temp: n } });
    if (out) onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("logReading").replace("+ ", "")}
      footer={
        <Button onClick={save} loading={busy} disabled={!has || !loc} block className="rounded-full">
          {t("logIt")}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          {cards.map((x) => (
            <button key={x.id} type="button" aria-pressed={loc === x.id} onClick={() => setLoc(x.id)} className={cn("h-10 rounded-full border px-3.5 text-[13px] font-semibold", loc === x.id ? "border-season bg-season text-white" : "border-line-3 text-ink-2")}>
              {pick(x, "name", locale)}
            </button>
          ))}
        </div>
        <div className="flex flex-col items-center gap-2">
          <input aria-label={t("readingFor", { name: c ? pick(c, "name", locale) : "" })} dir="ltr" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} placeholder="0.0" autoFocus className={cn("tabular h-24 w-56 rounded-tile border-2 bg-field text-center text-[56px] font-bold outline-none transition-colors", ok === null ? "border-line" : ok ? "border-action text-success-ink" : "border-danger text-danger-ink")} />
          {c && <p className="text-[13px] text-ink-3">{t("allowed", { range: range(c.tempMin, c.tempMax) })}</p>}
          <AnimatePresence mode="wait">
            {ok !== null && (
              <motion.p key={String(ok)} initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={spring.pop} className={cn("rounded-full px-3 py-1 text-[14px] font-bold", ok ? "bg-action-soft text-success-ink" : "bg-danger-soft text-danger-ink")}>
                {ok ? t("inRange") : t("outOfRange")}
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      </div>
    </Dialog>
  );
}


