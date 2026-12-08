"use client";

import { CloudOff } from "@/components/ui/icons";
import { motion } from "motion/react";
import { Roll } from "@/components/ui/roll";
import { usePosText } from "./lib/i18n";
import { orderNumberText } from "./lib/offline";
import type { PosOrderDetail } from "./lib/types";

/** The sale is paid: its slip feeds out of the printer slot, gets stamped, and the change rolls up big. */
export function PaidSlip({ detail, change }: { detail: PosOrderDetail; change: number }) {
  const { t, money, name } = usePosText();
  const items = detail.items.filter((i) => i.status !== "void");
  const shown = items.slice(0, 5);
  return (
    <div className="flex w-full flex-col items-center" role="status">
      <div className="relative w-[300px]">
        {/* the slot */}
        <div className="relative z-10 h-4 rounded-full bg-gradient-to-b from-[#2c2c2c] to-black shadow-[0_8px_18px_-6px_rgb(0_0_0/.8)]">
          <span className="absolute inset-x-5 top-[7px] h-[3px] rounded-full bg-black" />
        </div>
        <div className="-mt-2 overflow-hidden px-4 pb-6">
          <motion.div
            initial={{ y: "-102%" }}
            animate={{ y: ["-102%", "-70%", "-66%", "-34%", "-30%", "0%"] }}
            transition={{ duration: 1.05, times: [0, 0.22, 0.34, 0.58, 0.68, 1], ease: "easeOut" }}
            className="relative bg-white px-5 pt-5 pb-[74px] text-start text-black shadow-[0_24px_50px_-18px_rgb(0_0_0/.7)]"
            style={{ clipPath: "polygon(0 0,100% 0,100% calc(100% - 9px),95% 100%,90% calc(100% - 9px),85% 100%,80% calc(100% - 9px),75% 100%,70% calc(100% - 9px),65% 100%,60% calc(100% - 9px),55% 100%,50% calc(100% - 9px),45% 100%,40% calc(100% - 9px),35% 100%,30% calc(100% - 9px),25% 100%,20% calc(100% - 9px),15% 100%,10% calc(100% - 9px),5% 100%,0 calc(100% - 9px))" }}
          >
            <p className="text-center text-[11px] font-bold tracking-[.3em]" dir="ltr">
              CafeFlow
            </p>
            {detail.deliveryApp ? (
              <p className="my-1 text-center text-2xl leading-tight font-black">
                {t(detail.deliveryApp)} #{detail.externalRef}
              </p>
            ) : detail.driveNumber !== null ? (
              <p className="my-1 text-center text-2xl leading-tight font-black">{t("driveN", { n: detail.driveNumber })}</p>
            ) : (
              <p className="mb-2 text-center text-[11px] text-neutral-500">#{orderNumberText(detail)}</p>
            )}
            {detail.offline && !detail.offline.syncedAt && (
              <p data-offline-slip className="mb-2 flex items-center justify-center gap-1 text-center text-[11px] font-semibold text-amber-700">
                <CloudOff className="size-3.5" aria-hidden />
                {t("offlineSlipNote")}
              </p>
            )}
            <ul className="border-y border-dashed border-neutral-300 py-2 text-[13px]">
              {shown.map((i) => (
                <li key={i.id} className="flex justify-between gap-3 py-0.5">
                  <span className="truncate">
                    {i.qty}× {name(i)}
                  </span>
                  <span className="tabular shrink-0">{money(i.total)}</span>
                </li>
              ))}
              {items.length > shown.length && <li className="text-neutral-500">+{items.length - shown.length}</li>}
            </ul>
            <p className="mt-2 flex justify-between text-[17px] font-bold">
              <span>{t("total")}</span>
              <span className="tabular">{money(detail.total)}</span>
            </p>
            <motion.span
              initial={{ scale: 3, opacity: 0, rotate: -26 }}
              animate={{ scale: 1, opacity: 1, rotate: -13 }}
              transition={{ delay: 1.0, type: "spring", stiffness: 520, damping: 22 }}
              className="absolute inset-x-0 bottom-6 mx-auto w-fit rounded-lg border-[3px] border-[#0e7a43] px-3 py-0.5 text-xl font-black text-[#0e7a43] mix-blend-multiply"
            >
              {t("paidStamp")}
            </motion.span>
          </motion.div>
        </div>
      </div>
      <motion.h3 initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.7 }} className="text-2xl font-bold">
        {t("paidDone")}
      </motion.h3>
      {change > 0 && (
        <motion.div initial={{ opacity: 0, scale: 0.7, y: 14 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ delay: 0.5, type: "spring", stiffness: 380, damping: 20 }} className="mt-3 rounded-2xl bg-action px-8 py-2.5 text-center text-white shadow-[0_16px_40px_-12px_rgb(14_122_67/.8)]">
          <p className="text-xs opacity-80">{t("changeShort")}</p>
          <Roll text={money(change)} className="text-[34px] leading-tight font-bold" />
        </motion.div>
      )}
    </div>
  );
}
