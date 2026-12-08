"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { adminDict } from "@/i18n/dictionaries/admin";
import { useLocale, useT } from "@/i18n/client";
import { formatMoney } from "@/lib/money";

type Hour = { hour: number; orders: number; sales: number };
const TOP = 22;
const CARD_W = 224;

const niceTop = (v: number) => {
  const p = 10 ** Math.floor(Math.log10(Math.max(1, v)));
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= v)!;
};
const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

/**
 * Sales by hour: one bar per hour of the business day, with the same weekday last week as a dashed
 * mark on each hour. Hovering an hour highlights it and shows its card beside it (never on top of it).
 */
export function HoursChart({ hours, last, upTo }: { hours: Hour[]; last: Hour[]; /** index of the current hour when the day is running */ upTo: number | null }) {
  const t = useT(adminDict);
  const { locale } = useLocale();
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<number | null>(null);
  const [W, setW] = useState(680);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);
  const money = (n: number) => formatMoney(n, locale);
  const H = W > 440 ? 360 : 230;
  const BASE = H - 24;
  const top = niceTop(Math.max(...hours.map((h) => h.sales), ...last.map((h) => h.sales), 1000));
  const slot = (W - 8) / 24;
  const cx = (i: number) => 4 + slot * i + slot / 2;
  const bw = Math.max(6, Math.min(26, slot * 0.62));
  const y = (v: number) => BASE - (v / top) * (BASE - TOP);
  const isFuture = (i: number) => upTo !== null && i > upTo;
  const busiest = hours.reduce((b, h, i) => (!isFuture(i) && h.sales > hours[b].sales ? i : b), 0);
  const cur = at === null ? null : hours[at];
  const was = at === null ? null : last[at];
  const diff = cur && was && was.sales > 0 ? Math.round(((cur.sales - was.sales) / was.sales) * 100) : null;
  const future = at !== null && isFuture(at);
  // The card sits beside the hovered hour: to its right in the first half, to its left after.
  const cardLeft = at === null ? 0 : cx(at) < W / 2 ? Math.min(W - CARD_W, cx(at) + bw / 2 + 12) : Math.max(0, cx(at) - bw / 2 - 12 - CARD_W);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-ink-2">
        <span className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-[3px] bg-season" aria-hidden /> {t("chartThis")}
        </span>
        <span className="flex items-center gap-2">
          <span className="w-5 border-t-2 border-dashed border-ink-3" aria-hidden /> {t("chartLast")}
        </span>
      </div>
      <div
        ref={box}
        dir="ltr"
        className="relative"
        data-chart="hours"
        onPointerMove={(e) => {
          const r = box.current!.getBoundingClientRect();
          setAt(Math.max(0, Math.min(23, Math.floor((((e.clientX - r.left) / r.width) * W - 4) / slot))));
        }}
        onPointerLeave={() => setAt(null)}
      >
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block overflow-visible" role="img" aria-label={t("byHour")}>
          {[0, 0.5, 1].map((k) => (
            <g key={k}>
              <line x1="0" x2={W} y1={y(top * k)} y2={y(top * k)} stroke="var(--color-line)" strokeWidth="1" />
              {k > 0 && (
                <text x="2" y={y(top * k) - 5} fontSize="11" fill="var(--color-ink-4)">
                  {money(top * k)}
                </text>
              )}
            </g>
          ))}
          {hours.map((h, i) =>
            i % (W < 440 ? 6 : 3) === 0 ? (
              <text key={i} x={cx(i)} y={H - 4} fontSize="11" textAnchor="middle" fill="var(--color-ink-3)">
                {hh(h.hour)}
              </text>
            ) : null,
          )}

          {/* hover band */}
          {at !== null && <rect x={cx(at) - slot / 2} y={TOP - 10} width={slot} height={BASE - TOP + 10} rx="6" fill="var(--color-control)" />}

          {/* this day: bars (the running hour pulses, future hours stay empty) */}
          {hours.map((h, i) => {
            if (isFuture(i) || h.sales <= 0) return null;
            const hgt = Math.max(3, BASE - y(h.sales));
            const dim = at !== null && at !== i;
            return (
              <motion.rect
                key={i}
                x={cx(i) - bw / 2}
                width={bw}
                rx={Math.min(4, bw / 2)}
                fill="var(--color-season)"
                opacity={dim ? 0.45 : 1}
                className={upTo === i ? "chart-now-bar" : undefined}
                initial={{ y: BASE, height: 0 }}
                whileInView={{ y: BASE - hgt, height: hgt }}
                viewport={{ once: true }}
                animate={{ y: BASE - hgt, height: hgt }}
                transition={{ type: "spring", stiffness: 260, damping: 26, delay: 0.02 * i }}
                data-bar={h.hour}
              />
            );
          })}

          {/* last week: a dashed mark on each hour */}
          {last.map((h, i) =>
            h.sales > 0 ? <line key={i} x1={cx(i) - slot * 0.42} x2={cx(i) + slot * 0.42} y1={y(h.sales)} y2={y(h.sales)} stroke="var(--color-ink-3)" strokeWidth="2" strokeDasharray="4 3" strokeLinecap="round" opacity={at !== null && at !== i ? 0.4 : 0.85} /> : null,
          )}
          <line x1="0" x2={W} y1={BASE} y2={BASE} stroke="var(--color-line-strong)" strokeWidth="1" />

          {/* the busiest hour, named above its bar */}
          {hours[busiest]?.sales > 0 && at === null && (
            <motion.text initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.9 }} x={Math.min(W - 50, Math.max(50, cx(busiest)))} y={y(hours[busiest].sales) - 8} textAnchor="middle" fontSize="12.5" fontWeight="700" fill="var(--color-ink)">
              {t("chartPeak", { h: hh(hours[busiest].hour) })}
            </motion.text>
          )}
        </svg>

        <AnimatePresence>
          {at !== null && cur && (
            <motion.div
              key="card"
              className="pointer-events-none absolute top-0 z-10"
              style={{ width: CARD_W }}
              initial={{ opacity: 0, scale: 0.9, left: cardLeft }}
              animate={{ opacity: 1, scale: 1, left: cardLeft }}
              exit={{ opacity: 0, scale: 0.92 }}
              transition={{ type: "spring", stiffness: 460, damping: 34 }}
              data-hour-card
            >
              <div className="rounded-2xl border border-line-strong bg-sheet p-3 text-start shadow-pop" dir={locale === "ar" ? "rtl" : "ltr"}>
                <p className="text-xs text-ink-3">
                  <bdi dir="ltr">{`${hh(cur.hour)} – ${hh((cur.hour + 1) % 24)}`}</bdi>
                </p>
                <p className="tabular text-lg font-bold">{future ? "—" : money(cur.sales)}</p>
                <p className="text-xs text-ink-2">{future ? t("chartNotYet") : t("ordersCount", { count: cur.orders })}</p>
                <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-line pt-1.5 text-xs text-ink-3">
                  <span className="whitespace-nowrap">
                    {t("chartLastShort")} <span className="tabular">{money(was?.sales ?? 0)}</span>
                  </span>
                  {diff !== null && !future && <span className={diff >= 0 ? "font-bold whitespace-nowrap text-success-ink" : "font-bold whitespace-nowrap text-danger-ink"}>{`${diff >= 0 ? "▲" : "▼"} ${Math.abs(diff)}%`}</span>}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
