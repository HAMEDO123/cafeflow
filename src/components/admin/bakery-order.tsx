"use client";

import { Check, Minus, Plus, Search, Send, X } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { displayQty, groupKeyOf, groupRows, LevelPill, unitKey, type BakeryStockItem } from "@/components/inventory/bakery-stock";
import { usePortal } from "@/components/portal/portal-context";
import { firstGroup, GroupChips } from "@/components/inventory/stock-browser";
import { useToast } from "@/components/ui/toast";
import { invDict } from "@/i18n/dictionaries/inventory";
import { errorMessage, errorsDict } from "@/i18n/dictionaries/errors";
import { useLocale, useT } from "@/i18n/client";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";

export type OrderWire = { id: number; branchId: number; status: "open" | "sent" | "cancelled"; note: string | null; /** the bakery couldn't send it: why */ reply: string | null; /** the shipment that sent it */ transferId?: number | null; createdAt: string; sentAt: string | null; requestedByName: string | null; branchAr: string; branchEn: string; lines: { itemId: number; nameAr: string; nameEn: string; baseUnit: "g" | "ml" | "pcs"; qty: number }[] };

const toBase = (u: BakeryStockItem["baseUnit"], shown: number) => (u === "pcs" ? Math.round(shown) : Math.round(shown * 1000));
const stepOf = (u: BakeryStockItem["baseUnit"]) => (u === "pcs" ? 1 : 0.5);
/** The most a branch can order: what the bakery has now, less what branches already asked for (shown units). */
const maxOf = (r: BakeryStockItem) => displayQty(r.baseUnit, Math.max(0, r.onHand - (r.asked ?? 0)));

/** The branch manager orders from the central bakery: what it has, how many of each, send. */
export function BakeryOrder({ rows, orders }: { rows: BakeryStockItem[]; orders: OrderWire[] }) {
  const t = useT(invDict);
  const te = useT(errorsDict);
  const { locale } = useLocale();
  const { portal } = usePortal();
  const router = useRouter();
  const toast = useToast();
  const [want, setWant] = useState<Record<number, number>>({}); // shown units (pcs / kg / L)
  const [q, setQ] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [group, setGroup] = useState(() => firstGroup(rows, t));
  const needle = q.trim().toLowerCase();
  // One group at a time; a search looks across all of them.
  const list = useMemo(() => rows.filter((r) => (needle ? r.nameAr.toLowerCase().includes(needle) || r.nameEn.toLowerCase().includes(needle) : groupKeyOf(r) === group)), [rows, group, needle]);
  const picked = rows.filter((r) => (want[r.itemId] ?? 0) > 0);
  const set = (r: BakeryStockItem, v: number) => setWant((w) => ({ ...w, [r.itemId]: Math.min(maxOf(r), Math.max(0, Math.round(v * 100) / 100)) }));
  // The bakery's numbers change live: never keep more in the order than it has now.
  useEffect(() => {
    setWant((w) => {
      let changed = false;
      const next = { ...w };
      for (const r of rows) if ((next[r.itemId] ?? 0) > maxOf(r)) {
        next[r.itemId] = maxOf(r);
        changed = true;
      }
      return changed ? next : w;
    });
  }, [rows]);

  const send = async () => {
    if (!picked.length) return;
    setBusy(true);
    try {
      await api("/api/stock-orders", { body: { lines: picked.map((r) => ({ itemId: r.itemId, qty: toBase(r.baseUnit, want[r.itemId]) })), note: note.trim() || null }, app: portal });
      toast.success(t("ordSent"));
      setWant({});
      setNote("");
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(te, err));
      router.refresh();
    } finally {
      setBusy(false);
    }
  };
  const cancel = async (id: number) => {
    try {
      await api(`/api/stock-orders/${id}/cancel`, { method: "POST", app: portal });
      router.refresh();
    } catch {
      toast.error(t("ordFailed"));
    }
  };
  const open = orders.filter((o) => o.status === "open");
  const past = orders.filter((o) => o.status !== "open").slice(0, 8);
  const when = (iso: string) => new Intl.DateTimeFormat(locale === "ar" ? "ar-JO-u-nu-latn" : "en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Amman" }).format(new Date(iso));

  return (
    <div className="grid gap-5 pb-28 lg:grid-cols-[1.4fr_1fr] [&>*]:min-w-0">
      <section>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full border border-line bg-surface px-4">
            <Search className="size-4 text-ink-3" aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("bkSearch")} className="h-full min-w-0 flex-1 bg-transparent text-[15px] focus:outline-none" />
          </label>
        </div>
        {!needle && (
          <div className="mt-2">
            <GroupChips rows={rows} value={group} onChange={setGroup} />
          </div>
        )}
        <div className="mt-4 flex flex-col gap-4" data-order-items>
          {groupRows(list, t).map((g) => (
            <div key={g.key}>
              {needle && <h3 className="mb-1.5 text-[13px] font-bold text-ink-3">{g.title}</h3>}
              <ul className="divide-y divide-line rounded-tile border border-line bg-surface">
                {g.rows.map((r) => {
                  const v = want[r.itemId] ?? 0;
                  return (
                    <li key={r.itemId} className={cn("flex items-center gap-3 px-3.5 py-2", v > 0 && "bg-action-soft/40")} data-item={r.itemId}>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[14.5px] font-semibold">{locale === "ar" ? r.nameAr : r.nameEn}</p>
                        <p className="mt-0.5 flex items-center gap-2 text-[12px] text-ink-3">
                          <LevelPill level={r.level} t={t} />
                          {t("ordAtBakery", { qty: displayQty(r.baseUnit, r.onHand), unit: t(unitKey(r.baseUnit)) })}
                          {(r.asked ?? 0) > 0 && <span data-asked>· {t("ordAsked", { qty: displayQty(r.baseUnit, Math.min(r.asked ?? 0, r.onHand)) })}</span>}
                          {v > 0 && v >= maxOf(r) && <span className="font-semibold text-season-ink" data-at-max>· {t("ordAllOfIt")}</span>}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5" dir="ltr">
                        <button type="button" onClick={() => set(r, v - stepOf(r.baseUnit))} disabled={v <= 0} aria-label={t("bkLess")} className="grid size-10 place-items-center rounded-full border border-line-strong disabled:opacity-30">
                          <Minus className="size-4" aria-hidden />
                        </button>
                        <input
                          inputMode="decimal"
                          value={v || ""}
                          placeholder="0"
                          onChange={(e) => set(r, Number(e.target.value.replace(",", ".")) || 0)}
                          aria-label={t("bkQty")}
                          className="tabular h-10 w-16 rounded-control border border-line-strong bg-input text-center text-[16px] font-bold focus:border-season focus:outline-none"
                          data-qty={r.itemId}
                        />
                        <button type="button" onClick={() => set(r, v + stepOf(r.baseUnit))} disabled={v >= maxOf(r)} aria-label={t("bkMore")} className="grid size-10 place-items-center rounded-full bg-action text-white disabled:opacity-30" data-action="add">
                          <Plus className="size-4" aria-hidden />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <aside className="flex flex-col gap-4">
        <section className="rounded-tile border border-line bg-surface p-4">
          <h2 className="text-[16px] font-bold">{t("ordOpen")}</h2>
          {open.length === 0 ? (
            <p className="mt-2 text-[13px] text-ink-3">{t("ordNoneOpen")}</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {open.map((o) => (
                <li key={o.id} className="rounded-control border border-season-line bg-season-soft/40 p-3" data-order={o.id} data-status={o.status}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-bold text-season-ink">{t("ordWaiting")}</span>
                    <span className="text-[12px] text-ink-3">{when(o.createdAt)}</span>
                  </div>
                  <p className="mt-1 text-[13px]">{o.lines.map((l) => `${displayQty(l.baseUnit, l.qty)} ${t(unitKey(l.baseUnit))} ${locale === "ar" ? l.nameAr : l.nameEn}`).join("، ")}</p>
                  <button type="button" onClick={() => void cancel(o.id)} className="mt-2 flex min-h-9 items-center gap-1 text-[12.5px] font-semibold text-danger-ink" data-action="cancel-order">
                    <X className="size-3.5" aria-hidden />
                    {t("ordCancel")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        {past.length > 0 && (
          <section className="rounded-tile border border-line bg-surface p-4">
            <h2 className="text-[16px] font-bold">{t("ordPast")}</h2>
            <ul className="mt-2 divide-y divide-line">
              {past.map((o) => (
                <li key={o.id} className="py-2 text-[13px]" data-order={o.id} data-status={o.status}>
                  <div className="flex items-center justify-between gap-2">
                    <span className={cn("flex items-center gap-1 font-bold", o.status === "sent" ? "text-success-ink" : "text-ink-3")}>
                      {o.status === "sent" && <Check className="size-3.5" aria-hidden />}
                      {t(o.status === "sent" ? "ordSentByBakery" : o.reply ? "rqDeclinedLabel" : "ordCancelled")}
                    </span>
                    <span className="text-[12px] text-ink-3">{when(o.sentAt ?? o.createdAt)}</span>
                  </div>
                  <p className="mt-0.5 truncate text-ink-2">{o.lines.map((l) => `${displayQty(l.baseUnit, l.qty)} ${locale === "ar" ? l.nameAr : l.nameEn}`).join("، ")}</p>
                  {o.reply && <p className="mt-0.5 text-danger-ink" data-reply>{t("rqBakerySaid", { reply: o.reply })}</p>}
                </li>
              ))}
            </ul>
          </section>
        )}
      </aside>

      <AnimatePresence>
        {picked.length > 0 && (
          <motion.div initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 80, opacity: 0 }} transition={spring.sheet} className="fixed inset-x-3 bottom-[max(12px,env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-[720px] flex-wrap items-center gap-2 rounded-[22px] border border-line bg-sheet p-2.5 shadow-pop lg:start-[calc(var(--sidebar,0px)+12px)]" data-order-bar>
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder={t("ordNote")} className="h-11 min-w-0 flex-1 rounded-full border border-line bg-input px-4 text-[14px] focus:outline-none" />
            <motion.button type="button" whileTap={{ scale: 0.97 }} disabled={busy} onClick={send} className="flex h-11 items-center gap-2 rounded-full bg-action px-5 text-[15px] font-bold text-white disabled:opacity-60" data-action="send-order">
              <Send className="size-4 rtl:-scale-x-100" aria-hidden />
              {t("ordSend", { n: picked.length })}
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
