"use client";

import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { CarFront } from "@/components/ui/icons";
import { menuDict } from "@/i18n/dictionaries/menu";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useEventStream } from "@/lib/use-event-stream";
import type { DriveBoard } from "@/server/drive";

/** Numbers on a screen at the lane. A number that becomes ready flies over and beats for a while. */
export function DriveBoardScreen({ token, branch, initial, qr }: { token: string; branch: { nameAr: string; nameEn: string }; initial: DriveBoard; qr: string }) {
  const t = useT(menuDict);
  const { locale } = useLocale();
  const [board, setBoard] = useState(initial);
  const load = useCallback(() => void api<DriveBoard>(`/api/d/${token}/board`).then(setBoard, () => undefined), [token]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEventStream(`/api/stream?board=${token}`, {
    onEvent: () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(load, 150);
    },
    onReconnect: load,
  });
  useEffect(() => {
    const id = setInterval(load, 20_000);
    return () => clearInterval(id);
  }, [load]);

  return (
    <div className="flex min-h-dvh flex-col bg-bg p-6 text-ink lg:p-10" data-drive-board>
      <header className="flex items-center gap-4 pb-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/cafeflow-icon-512.png" alt="CafeFlow" className="size-16 rounded-2xl" />
        <div>
          <p className="text-3xl font-black">{t("drive")}</p>
          <p className="text-lg text-ink-3">{t("atBranch", { branch: pick(branch, "name", locale) })}</p>
        </div>
        {!board.open && <p className="ms-auto rounded-full bg-danger-soft px-6 py-3 text-xl font-bold text-danger-ink">{t("driveBoardClosed")}</p>}
        {board.open && (
          <div className="ms-auto flex items-center gap-4">
            <p className="max-w-52 text-end text-xl leading-snug font-bold">{t("driveBoardScan")}</p>
            <div className="size-28 rounded-2xl bg-white p-2 [&_svg]:size-full" dangerouslySetInnerHTML={{ __html: qr }} />
          </div>
        )}
      </header>
      <main className="grid flex-1 grid-cols-1 gap-6 md:grid-cols-2">
        <Side title={t("driveBoardReady")} numbers={board.ready} ready empty={t("driveBoardNone")} />
        <Side title={t("driveBoardPreparing")} numbers={board.preparing} empty={t("driveBoardNone")} />
      </main>
    </div>
  );
}

function Side({ title, numbers, ready = false, empty }: { title: string; numbers: number[]; ready?: boolean; empty: string }) {
  return (
    <section className={cn("flex flex-col rounded-[36px] border-2 p-6 lg:p-8", ready ? "border-action bg-action-soft" : "border-line bg-surface")} data-side={ready ? "ready" : "preparing"}>
      <h2 className={cn("mb-6 flex items-center gap-3 text-3xl font-black lg:text-4xl", ready ? "text-success-ink" : "text-info-ink")}>
        <CarFront className="size-9" aria-hidden />
        {title}
      </h2>
      {numbers.length === 0 ? (
        <p className="m-auto text-2xl text-ink-4">{empty}</p>
      ) : (
        <ul className="grid grid-cols-2 content-start gap-4 xl:grid-cols-3">
          <AnimatePresence mode="popLayout">
            {numbers.map((n) => (
              <motion.li
                key={n}
                layout
                initial={{ scale: 0.4, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.4, opacity: 0, transition: { duration: 0.25 } }}
                transition={{ type: "spring", stiffness: 260, damping: 18 }}
                className={cn("tabular grid place-items-center rounded-[28px] py-6 text-[clamp(56px,8vw,120px)] leading-none font-black", ready ? "bg-action text-white shadow-[0_18px_50px_rgba(14,122,67,.45)]" : "bg-control text-ink")}
              >
                {ready ? (
                  <motion.span animate={{ scale: [1, 1.1, 1] }} transition={{ duration: 1.1, repeat: 9 }}>
                    {n}
                  </motion.span>
                ) : (
                  n
                )}
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
    </section>
  );
}
