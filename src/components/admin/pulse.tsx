"use client";

import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Receipt, CarFront, QrCode } from "@/components/ui/icons";
import { usePortal } from "@/components/portal/portal-context";
import { Money } from "@/components/ui";
import { adminDict } from "@/i18n/dictionaries/admin";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { api } from "@/lib/api";
import { useEventStream } from "@/lib/use-event-stream";
import type { PulseOrder } from "@/server/pulse";

/** The latest orders of the branch(es), live: each new one drops in on top and pushes the rest down. */
export function Pulse({ initial, branchId, showBranch }: { initial: PulseOrder[]; branchId: number | null; showBranch: boolean }) {
  const t = useT(adminDict);
  const { locale } = useLocale();
  const { portal, stream } = usePortal();
  const [list, setList] = useState(initial);
  const [now, setNow] = useState(() => Date.now());
  const seen = useRef(new Set(initial.map((o) => o.id)));
  const load = useCallback(async () => {
    const next = await api<PulseOrder[]>(`/api/admin/pulse${branchId ? `?branch=${branchId}` : ""}`, { app: portal }).catch(() => null);
    if (next) setList(next);
  }, [branchId, portal]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEventStream(stream, {
    onEvent: (e) => {
      if (!e.type.startsWith("order.")) return;
      clearTimeout(timer.current);
      timer.current = setTimeout(load, 250);
    },
    onReconnect: load,
  });
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => setList(initial), [initial]);
  useEffect(() => {
    const id = setTimeout(() => list.forEach((o) => seen.current.add(o.id)), 2600);
    return () => clearTimeout(id);
  }, [list]);

  const ago = (iso: string) => {
    const m = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
    return m < 1 ? t("agoNow") : m < 60 ? t("agoMin", { n: m }) : t("agoHour", { n: Math.floor(m / 60) });
  };
  if (!list.length) return <p className="py-10 text-center text-ink-3">{t("noSales")}</p>;
  return (
    <ul className="relative flex flex-col gap-2" data-pulse>
      <AnimatePresence mode="popLayout" initial={false}>
        {list.map((o) => {
          const fresh = !seen.current.has(o.id);
          return (
            <motion.li
              key={o.id}
              layout
              data-order={o.id}
              initial={{ opacity: 0, y: -44, scale: 0.86, rotateX: 40 }}
              animate={{ opacity: 1, y: 0, scale: 1, rotateX: 0 }}
              exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.18 } }}
              transition={{ type: "spring", stiffness: 380, damping: 28 }}
              className="relative flex items-center gap-3 overflow-hidden rounded-2xl border border-line bg-field px-3 py-2.5"
            >
              {fresh && <motion.span className="absolute inset-0 bg-season" initial={{ opacity: 0.45 }} animate={{ opacity: 0 }} transition={{ duration: 2.2 }} aria-hidden />}
              <span className="relative grid size-10 shrink-0 place-items-center rounded-full bg-control text-season-ink">{o.drive !== null ? <CarFront className="size-[18px]" aria-hidden /> : o.source === "qr" ? <QrCode className="size-[18px]" aria-hidden /> : <Receipt className="size-[18px]" aria-hidden />}</span>
              <span className="relative min-w-0 flex-1">
                <span className="block truncate text-[14px] font-semibold">{o.items.map((i) => `${i.qty > 1 ? `${i.qty}× ` : ""}${pick(i, "name", locale)}`).join("، ") || "—"}</span>
                <span className="block truncate text-xs text-ink-3">
                  {[showBranch ? pick({ nameAr: o.branchAr, nameEn: o.branchEn }, "name", locale) : null, o.drive !== null ? t("driveN", { n: o.drive }) : o.table ? t("tableN", { label: o.table }) : null, `#${o.number}`, o.guest ?? null, ago(o.createdAt)].filter(Boolean).join(" · ")}
                </span>
              </span>
              <Money fils={o.total} className="relative shrink-0 text-[15px] font-bold" />
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ul>
  );
}
