"use client";

import { Printer } from "@/components/ui/icons";
import { useEffect } from "react";
import { invDict } from "@/i18n/dictionaries/inventory";
import { useT } from "@/i18n/client";

/** Print button for the delivery slip; `auto` prints once the slip (and its QR) is on screen. */
export function SlipPrint({ auto = false }: { auto?: boolean }) {
  const t = useT(invDict);
  useEffect(() => {
    if (!auto) return;
    const id = setTimeout(() => window.print(), 400);
    return () => clearTimeout(id);
  }, [auto]);
  return (
    <button type="button" onClick={() => window.print()} className="no-print mt-3 flex h-11 items-center gap-2 rounded-full bg-black px-5 text-[14px] font-bold text-white" data-action="print-slip">
      <Printer className="size-4" aria-hidden />
      {t("slipPrint")}
    </button>
  );
}
