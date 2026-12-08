"use client";

import { Eye, EyeOff } from "@/components/ui/icons";
import { motion, useAnimationControls } from "motion/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Input } from "@/components/ui";
import { adminDict } from "@/i18n/dictionaries/admin";
import { errorMessage, errorsDict } from "@/i18n/dictionaries/errors";
import { useT } from "@/i18n/client";
import { api } from "@/lib/api";

/** Owner sign-in (email + password). Shakes on a wrong password. */
export function LoginForm() {
  const router = useRouter();
  const t = useT(adminDict);
  const te = useT(errorsDict);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const shake = useAnimationControls();

  return (
    <motion.form
      animate={shake}
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        setBusy(true);
        setError(null);
        try {
          await api("/api/auth/owner/login", { body: { email: String(form.get("email") ?? "").trim(), password: form.get("password") } });
          router.replace("/admin");
          router.refresh();
        } catch (err) {
          setError(errorMessage(te, err));
          setBusy(false);
          void shake.start({ x: [0, -10, 10, -7, 7, -3, 0], transition: { duration: 0.42 } });
        }
      }}
    >
      <Input name="email" type="email" label={t("email")} autoComplete="username" required dir="ltr" />
      <div className="relative">
        <Input
          name="password"
          type={show ? "text" : "password"}
          label={t("password")}
          autoComplete="current-password"
          required
          dir="ltr"
          error={error}
          inputClassName="pr-12"
        />
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          aria-label={show ? t("hidePassword") : t("showPassword")}
          className="absolute right-0.5 top-[30px] flex size-11 items-center justify-center rounded-control text-ink-3 hover:text-ink"
        >
          {show ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
        </button>
      </div>
      <Button type="submit" size="lg" loading={busy} block className="mt-1 rounded-full">
        {t("signIn")}
      </Button>
    </motion.form>
  );
}
