"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { usePortal } from "@/components/portal/portal-context";
import { useToast } from "@/components/ui";
import { errorMessage, errorsDict } from "@/i18n/dictionaries/errors";
import { useT } from "@/i18n/client";
import { api } from "@/lib/api";

/** POST to an inventory endpoint as the /stock app; refreshes the page on success, toasts the error otherwise. */
export function useStockCall() {
  const toast = useToast();
  const te = useT(errorsDict);
  const router = useRouter();
  const { portal } = usePortal();
  const [busy, setBusy] = useState(false);
  const call = useCallback(
    async <T,>(url: string, body?: unknown): Promise<T | null> => {
      setBusy(true);
      try {
        const out = await api<T>(url, { body, app: portal });
        router.refresh();
        return out;
      } catch (err) {
        toast.error(errorMessage(te, err));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [router, toast, te, portal],
  );
  return { call, busy };
}
