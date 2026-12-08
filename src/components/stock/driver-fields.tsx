"use client";

import { Truck } from "@/components/ui/icons";
import { useEffect, useState } from "react";
import { invDict } from "@/i18n/dictionaries/inventory";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/cn";

/** Who drives a shipment from the bakery. Kept on the device, so the usual driver is already filled in. */
export type Driver = { name: string; plate: string; phone: string };

const KEY = "cafeflow.bakery.driver";
const EVENT = "cafeflow-driver";
const EMPTY: Driver = { name: "", plate: "", phone: "" };

export function readDriver(): Driver {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Driver> | null;
    return { name: d?.name ?? "", plate: d?.plate ?? "", phone: d?.phone ?? "" };
  } catch {
    return EMPTY;
  }
}

function writeDriver(d: Driver) {
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    // private mode: the fields still work for this send
  }
  window.dispatchEvent(new Event(EVENT));
}

/** Name, car number and a phone number with at least 9 digits. */
export const driverComplete = (d: Driver) => d.name.trim().length > 1 && d.plate.trim().length > 0 && d.phone.replace(/\D/g, "").length >= 9;

/** The driver as the server takes it (trimmed). */
export const driverBody = (d: Driver) => ({ name: d.name.trim(), plate: d.plate.trim(), phone: d.phone.trim() });

/** The current driver, shared by every place in the app that sends. */
export function useDriver(): [Driver, (d: Driver) => void] {
  const [driver, setDriver] = useState<Driver>(EMPTY);
  useEffect(() => {
    const sync = () => setDriver(readDriver());
    sync();
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, []);
  return [driver, writeDriver];
}

export function DriverFields({ className, highlight = false }: { className?: string; /** missing fields after a send was tried */ highlight?: boolean }) {
  const t = useT(invDict);
  const [d, set] = useDriver();
  const field = (key: keyof Driver, label: string, props: React.InputHTMLAttributes<HTMLInputElement>) => {
    const empty = key === "phone" ? d.phone.replace(/\D/g, "").length < 9 : d[key].trim() === "";
    return (
      <label className="flex min-w-0 flex-col gap-1 text-[12.5px] font-semibold text-ink-2">
        {label}
        <input
          value={d[key]}
          onChange={(e) => set({ ...d, [key]: e.target.value })}
          maxLength={key === "name" ? 60 : 20}
          className={cn("h-[46px] min-w-0 rounded-control border bg-field px-3 text-[15px] text-ink focus:outline-none", highlight && empty ? "border-danger" : "border-line")}
          data-driver={key}
          {...props}
        />
      </label>
    );
  };
  return (
    <section className={cn("rounded-[18px] border border-line bg-sheet p-3.5", className)} data-driver-fields>
      <p className="mb-2 flex items-center gap-2 text-[14px] font-bold">
        <Truck className="size-4 rtl:-scale-x-100" aria-hidden />
        {t("driverTitle")}
      </p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {field("name", t("driverName"), { autoComplete: "name" })}
        {field("plate", t("driverPlate"), { dir: "ltr", autoCapitalize: "characters" })}
        {field("phone", t("driverPhone"), { dir: "ltr", inputMode: "tel", autoComplete: "tel" })}
      </div>
      <p className="mt-2 text-[11.5px] text-ink-4">{t("driverHint")}</p>
    </section>
  );
}
