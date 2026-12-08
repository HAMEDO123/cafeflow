"use client";

import { motion, useAnimationControls } from "motion/react";
import { useState } from "react";
import { PinPad } from "@/components/ui/pin-pad";
import { api } from "@/lib/api";
import { usePosText } from "./lib/i18n";
import { isConnectionError, sealPin } from "./lib/offline";
import { haptic } from "./lib/sound";
import { PosModal } from "./overlay";

/** PinPad that shakes and buzzes on a wrong PIN. `submit` throws on failure. */
export function ShakingPinPad({ submit, label }: { submit: (pin: string) => Promise<void>; label?: string }) {
  const { err } = usePosText();
  const controls = useAnimationControls();
  const [error, setError] = useState<string | null>(null);
  return (
    <motion.div animate={controls} className="w-full">
      <PinPad
        label={label}
        error={error}
        onComplete={async (pin) => {
          setError(null);
          try {
            await submit(pin);
            return true;
          } catch (e) {
            setError(err(e));
            haptic([30, 40, 30]);
            void controls.start({ x: [0, -14, 12, -9, 6, -3, 0], transition: { duration: 0.45 } });
            return false;
          }
        }}
      />
    </motion.div>
  );
}

/** `offlinePin`: typed with no connection, sealed for the server to check on upload (token is then ""). */
export type Approval = { token: string; managerName: string; offlinePin?: string };

/** "Manager approval" modal: a manager types their PIN, we get a short-lived approval token. */
export function ManagerPinModal({ open, action, onClose, onApproved }: { open: boolean; action: "discount" | "refund" | "void"; onClose: () => void; onApproved: (a: Approval) => void }) {
  const { t } = usePosText();
  return (
    <PosModal open={open} onClose={onClose} title={t("managerApproval")} width={420}>
      <p className="mb-4 text-center text-sm text-ink-2">{t("managerPinHint")}</p>
      {open && (
        <ShakingPinPad
          submit={async (pin) => {
            try {
              const res = await api<{ token: string; managerName: string }>("/api/pos/approve", { body: { pin, action }, app: "pos" });
              onApproved(res);
            } catch (e) {
              // No connection: the PIN can't be checked now. Seal it for the server to check on upload.
              const sealed = isConnectionError(e) ? await sealPin(pin, action) : null;
              if (!sealed) throw e;
              onApproved({ token: "", managerName: "", offlinePin: sealed });
            }
          }}
        />
      )}
    </PosModal>
  );
}
