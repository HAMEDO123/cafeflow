"use client";

import { Check } from "@/components/ui/icons";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/cn";
import { useNow } from "./clock";
import { agoText } from "./lib/format";
import { usePosText } from "./lib/i18n";
import type { WireOrder } from "./lib/types";
import { PosDrawer } from "./overlay";

export const orderDue = (o: Pick<WireOrder, "total" | "paidTotal" | "refundedTotal">) => Math.max(0, o.total - (o.paidTotal - o.refundedTotal));
export const pendingRounds = (o: WireOrder) => [...new Set(o.items.filter((i) => i.status === "pending").map((i) => i.addedRound))].sort((a, b) => a - b);

/** Orders the cashier should see in the drawer: open with something to collect, or waiting for the waiter. */
export function incomingOrders(orders: WireOrder[], loadedId: string | null): WireOrder[] {
  return orders
    .filter((o) => o.id !== loadedId && o.type !== "drive_thru") // the lane is on its own screen
    .filter((o) => o.status === "pending" || pendingRounds(o).length > 0 || orderDue(o) > 0)
    .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
}

export function IncomingDrawer({
  open,
  onClose,
  orders,
  busyId,
  onLoad,
  onAccept,
}: {
  open: boolean;
  onClose: () => void;
  orders: WireOrder[];
  busyId: string | null;
  onLoad: (o: WireOrder) => void;
  onAccept: (o: WireOrder, round: number) => void;
}) {
  const { t, name, money } = usePosText();
  const now = useNow();
  return (
    <PosDrawer open={open} onClose={onClose} title={t("incomingTitle")}>
      <div className="no-scrollbar -mx-1 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-1 pb-2">
        {orders.length === 0 && <p className="mt-10 text-center text-sm text-ink-5">{t("noIncoming")}</p>}
        <AnimatePresence initial={true}>
          {orders.map((o, i) => {
            const rounds = pendingRounds(o);
            const waiting = rounds.length > 0;
            const live = o.items.filter((it) => it.status !== "void");
            const due = orderDue(o);
            return (
              <motion.article
                key={o.id}
                layout
                initial={{ opacity: 0, y: -16, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1, transition: { type: "spring", stiffness: 420, damping: 22, delay: i * 0.09 + 0.12 } }}
                exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.18 } }}
                className={cn("shrink-0 rounded-tile border bg-field-2 px-4 py-3.5", waiting ? "border-season-line" : "border-line-2")}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-base font-bold">
                    {o.tableLabel ? t("tableN", { label: o.tableLabel }) : o.type === "pickup" ? t("pickup") : t("walkIn", { number: o.number })}
                    {o.guestName && <span className="ms-2 text-[14px] font-semibold text-season-ink">· {o.guestName}</span>}
                    <span className="ms-2 text-xs font-medium text-ink-3">#{o.number}</span>
                  </span>
                  <span className="rounded-full bg-season-soft px-2.5 py-0.5 text-xs text-season-ink">{agoText(t, o.createdAt, now)}</span>
                </div>
                <p className="mt-1.5 line-clamp-3 text-[13px] leading-relaxed text-ink-2">
                  {live.map((it) => `${it.qty}× ${name(it)}`).join("  ·  ")}
                </p>
                <div className="mt-3 flex items-center justify-between gap-2">
                  <span className="flex flex-col">
                    <span className="tabular text-base font-bold">{money(due || o.total)}</span>
                    {o.paymentStatus === "partial" && <span className="text-[11px] text-season-ink">{t("partialPaid")}</span>}
                    {waiting && <span className="text-[11px] text-season-ink">{t("waitingWaiter")}</span>}
                  </span>
                  <div className="flex gap-2">
                    {waiting && (
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.95 }}
                        disabled={busyId === o.id}
                        onClick={() => onAccept(o, rounds[0])}
                        className="flex min-h-11 items-center gap-1.5 rounded-full border border-season px-4 text-[13px] font-bold text-season-ink hover:bg-season-soft disabled:opacity-50"
                      >
                        <Check className="size-4" aria-hidden />
                        {t("acceptRound")}
                      </motion.button>
                    )}
                    {o.status !== "pending" && (
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.95 }}
                        disabled={busyId === o.id}
                        onClick={() => onLoad(o)}
                        className="min-h-11 rounded-full bg-action px-4 text-[13px] font-bold text-white hover:brightness-110 disabled:opacity-50"
                      >
                        {t("openInTicket")}
                      </motion.button>
                    )}
                  </div>
                </div>
              </motion.article>
            );
          })}
        </AnimatePresence>
      </div>
    </PosDrawer>
  );
}
