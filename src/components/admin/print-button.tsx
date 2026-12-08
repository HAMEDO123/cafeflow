"use client";

import { Printer } from "@/components/ui/icons";
import { useEffect } from "react";
import { Button } from "@/components/ui";
import { adminDict } from "@/i18n/dictionaries/admin";
import { useT } from "@/i18n/client";

/** Print button; with `auto`, opens the print dialog once the page (and its fonts) are ready. */
export function PrintButton({ auto }: { auto?: boolean }) {
  const t = useT(adminDict);
  useEffect(() => {
    if (!auto) return;
    let cancelled = false;
    void document.fonts.ready.then(() => !cancelled && setTimeout(() => window.print(), 300));
    return () => {
      cancelled = true;
    };
  }, [auto]);
  return (
    <Button onClick={() => window.print()} start={<Printer className="size-4" aria-hidden />} className="rounded-full">
      {t("print")}
    </Button>
  );
}
