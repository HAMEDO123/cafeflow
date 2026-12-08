"use client";

import { CarFront, LogOut, ShoppingCart } from "@/components/ui/icons";
import { motion } from "motion/react";
import { useState } from "react";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { AmountPad, toFils } from "./amount-pad";
import { usePosText } from "./lib/i18n";
import type { WireShift } from "./lib/types";

const QUICK = [0, 20_000, 50_000, 100_000];

/**
 * Shown after login when the cashier has no open shift: count the drawer and open. At a branch with a
 * drive-thru they pick the counter or the drive-thru window (its own drawer, one at a time).
 */
export function ShiftOpen({
  name,
  drive,
  onOpened,
  onLogout,
}: {
  name: string;
  /** The branch has a drive-thru; `till` is who else has its window open. */
  drive: { till: string | null } | null;
  onOpened: (shift: WireShift) => void;
  onLogout: () => void;
}) {
  const { t, money, err } = usePosText();
  const toast = useToast();
  const [kind, setKind] = useState<"counter" | "drive">("counter");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const fils = toFils(value);

  const open = async () => {
    setBusy(true);
    try {
      onOpened(await api<WireShift>("/api/shifts", { body: { openingCash: fils, ...(drive ? { kind } : {}) }, app: "pos" }));
    } catch (e) {
      toast.error(err(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto p-6">
      <motion.section
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        className="w-full max-w-md rounded-sheet border border-line-2 bg-field p-6"
        aria-labelledby="open-shift-title"
      >
        <h1 id="open-shift-title" className="text-2xl font-bold">
          {t("openShiftTitle")}
        </h1>
        <p className="mt-1 text-sm text-ink-3">
          {name} · {t("openShiftHint")}
        </p>
        {drive && (
          <fieldset className="mt-5">
            <legend className="mb-2 text-sm font-semibold text-ink-2">{t("tillPick")}</legend>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { k: "counter", icon: ShoppingCart, label: t("tillCounter"), hint: t("tillCounterHint"), taken: null },
                  { k: "drive", icon: CarFront, label: t("tillDrive"), hint: drive.till ? t("tillTaken", { name: drive.till }) : t("tillDriveHint"), taken: drive.till },
                ] as const
              ).map((o) => {
                const on = kind === o.k;
                const Icon = o.icon;
                return (
                  <button
                    key={o.k}
                    type="button"
                    aria-pressed={on}
                    disabled={!!o.taken}
                    data-till={o.k}
                    onClick={() => setKind(o.k)}
                    className={cn(
                      "flex min-h-[84px] flex-col items-start gap-1 rounded-control border-2 p-3 text-start transition-colors disabled:opacity-50",
                      on ? (o.k === "drive" ? "border-info bg-info-soft" : "border-ink bg-control") : "border-line-strong bg-key hover:bg-control-hover",
                    )}
                  >
                    <span className="flex items-center gap-1.5 text-[15px] font-bold">
                      <Icon className={cn("size-[18px]", o.k === "drive" && "text-info-ink")} aria-hidden />
                      {o.label}
                    </span>
                    <span className="text-xs text-ink-3">{o.hint}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}
        <div className="mt-5 rounded-control border border-line bg-well px-4 py-3 text-center">
          <div className="text-xs text-ink-3">{t("openingCash")}</div>
          <div className="tabular text-4xl font-bold tracking-tight" aria-live="polite">
            {money(fils)}
          </div>
        </div>
        <div className="mt-3 grid grid-cols-4 gap-2">
          {QUICK.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => setValue(q ? String(q / 1000) : "")}
              className="h-11 rounded-control border border-line-strong bg-key text-sm font-semibold hover:bg-control-hover"
            >
              {money(q)}
            </button>
          ))}
        </div>
        <AmountPad value={value} onChange={setValue} className="mt-3" />
        <motion.button
          type="button"
          whileTap={{ scale: 0.97 }}
          disabled={busy}
          onClick={open}
          className="mt-4 h-14 w-full rounded-full bg-action text-base font-bold text-white hover:brightness-110 disabled:opacity-60"
        >
          {busy ? t("working") : t("openShift")}
        </motion.button>
        <button type="button" onClick={onLogout} className="mx-auto mt-3 flex min-h-11 items-center gap-2 px-3 text-sm text-ink-3 hover:text-ink">
          <LogOut className="size-4" aria-hidden />
          {t("changeUser")}
        </button>
      </motion.section>
    </div>
  );
}
