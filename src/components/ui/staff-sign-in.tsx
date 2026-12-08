"use client";

import { ArrowLeft, ArrowRight, MapPin } from "@/components/ui/icons";
import { AnimatePresence, motion, useAnimationControls } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PortalHeader } from "@/components/portal/portal-meta";
import { PinPad } from "@/components/ui/pin-pad";
import { errorMessage, errorsDict } from "@/i18n/dictionaries/errors";
import { signinDict } from "@/i18n/dictionaries/signin";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { portalsDict } from "@/i18n/dictionaries/portals";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import { PORTAL_PATH, type Portal } from "@/lib/portals";

export type SignInSite = { id: number; nameAr: string; nameEn: string; kind: "store" | "kitchen" };
type StaffApp = Exclude<Portal, "admin">;

const siteKey = (app: StaffApp) => `cafeflow-${app}-site`;
const nameKey = (app: StaffApp) => `cafeflow-${app}-name`;

function readStore(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
function writeStore(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage blocked */
  }
}

/**
 * Staff sign-in of every portal except the owner's. Step 1: pick the branch (skipped when
 * there is only one). Step 2: type your name and PIN; no staff list is ever shown on the device.
 * The device remembers the last branch (marked "last time") and the last name.
 * `fixed`: a branch's own device. There is only its branch, and many people share it, so the last
 * name isn't filled in for the next one.
 * Someone with the right PIN at the wrong portal gets a link to theirs.
 */
export function StaffSignIn({ app, sites, fixed = false, onGesture, headerExtra }: { app: StaffApp; sites: SignInSite[]; fixed?: boolean; onGesture?: () => void; headerExtra?: ReactNode }) {
  const t = useT(signinDict);
  const te = useT(errorsDict);
  const tp = useT(portalsDict);
  const { locale, dir } = useLocale();
  const router = useRouter();
  const [site, setSite] = useState<SignInSite | null>(sites.length === 1 ? sites[0] : null);
  const [lastSiteId, setLastSiteId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [elsewhere, setElsewhere] = useState<Portal | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  // Staff PINs can be switched off on the server for a while: then the name alone signs in.
  const [pinsOff, setPinsOff] = useState(false);
  useEffect(() => {
    let live = true;
    fetch("/api/auth/staff/mode")
      .then((r) => (r.ok ? r.json() : null))
      .then((m: { pinsOff?: boolean } | null) => live && setPinsOff(!!m?.pinsOff))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const shake = useAnimationControls();
  const Back = dir === "rtl" ? ArrowRight : ArrowLeft;

  useEffect(() => {
    const last = Number(readStore(siteKey(app)));
    if (sites.some((s) => s.id === last)) setLastSiteId(last);
    if (!fixed) setName(readStore(nameKey(app)));
  }, [app, sites, fixed]);

  useEffect(() => {
    if (site && !name) nameRef.current?.focus();
    // focus only when the step opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site]);

  // The device's last branch first, then the rest in their usual order.
  const ordered = lastSiteId ? [...sites.filter((s) => s.id === lastSiteId), ...sites.filter((s) => s.id !== lastSiteId)] : sites;

  const fail = (message: string) => {
    setError(message);
    navigator.vibrate?.(160);
    void shake.start({ x: [0, -14, 14, -10, 10, -5, 5, 0], transition: { duration: 0.45 } });
  };

  const submit = async (pin: string) => {
    onGesture?.();
    if (!site) return false;
    setError(null);
    setElsewhere(null);
    const typed = name.trim();
    if (!typed) {
      fail(t("nameFirst"));
      nameRef.current?.focus();
      return false;
    }
    try {
      await api("/api/auth/staff/login", { body: { app, name: typed, pin, branchId: site.id } });
      writeStore(nameKey(app), typed);
      writeStore(siteKey(app), String(site.id));
      router.refresh();
      return true;
    } catch (err) {
      const mine = err instanceof ApiError && err.code === "wrong_portal" ? (err.details?.portals as Portal[] | undefined)?.[0] : undefined;
      if (mine) {
        setElsewhere(mine);
        fail(tp("wrongPortal", { name: tp(`name_${mine}`) }));
      } else fail(errorMessage(te, err));
      return false;
    }
  };

  return (
    <div className="flex min-h-dvh flex-col" onPointerDown={onGesture}>
      <PortalHeader portal={app}>{headerExtra}</PortalHeader>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-5 pb-8">
        <AnimatePresence mode="wait" initial={false}>
          {!site ? (
            <motion.section key="branch" className="mt-8" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={spring.press}>
              <h1 className="text-[28px] font-bold">{t("pickBranch")}</h1>
              <p className="mt-1 text-[14px] text-ink-2">{t("pickBranchHint")}</p>
              {sites.length === 0 && <p className="mt-6 rounded-card border border-line bg-surface p-4 text-[14px] text-ink-2">{t("noBranches")}</p>}
              <ul className="mt-6 grid grid-cols-2 gap-3">
                {ordered.map((s, i) => (
                  <motion.li key={s.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.press, delay: Math.min(i, 8) * 0.04 }}>
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      onClick={() => {
                        onGesture?.();
                        setError(null);
                        setSite(s);
                      }}
                      className={cn(
                        "relative flex h-24 w-full flex-col items-start justify-between rounded-tile border bg-surface p-3.5 text-start transition-colors hover:border-line-strong",
                        s.id === lastSiteId ? "border-season" : "border-line",
                      )}
                    >
                      <span className={cn("grid size-9 place-items-center rounded-full", s.kind === "kitchen" ? "bg-control text-ink-2" : "bg-season-soft text-season-ink")}>
                        <MapPin className="size-[18px]" strokeWidth={2.2} aria-hidden />
                      </span>
                      <span className="block text-[15px] leading-tight font-bold">{pick(s, "name", locale)}</span>
                      {(s.id === lastSiteId || s.kind === "kitchen") && (
                        <span className="absolute top-3 end-3 rounded-full bg-control px-2 py-0.5 text-[11px] font-semibold text-ink-2">
                          {s.id === lastSiteId ? t("lastUsed") : t("kitchen")}
                        </span>
                      )}
                    </motion.button>
                  </motion.li>
                ))}
              </ul>
            </motion.section>
          ) : (
            <motion.section key="login" className="mt-8 flex flex-col" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={spring.press}>
              <div className="flex items-center gap-2">
                <p className="text-[13px] font-semibold text-season-ink">
                  {pick(site, "name", locale)}
                </p>
                {sites.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setSite(null)}
                    className="ms-auto inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line-3 px-3 text-[13px] text-ink-2 hover:border-line-hover"
                  >
                    <Back className="size-4" aria-hidden />
                    {t("changeBranch")}
                  </button>
                )}
              </div>
              <h1 className="mt-1 text-[28px] font-bold">{t("signIn")}</h1>
              <p className="mt-1 text-[14px] text-ink-2">{t(pinsOff ? "signInHintNoPin" : "signInHint")}</p>

              <form
                className="mt-6 flex flex-col"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (pinsOff) void submit("");
                }}
              >
                <label className="flex flex-col gap-1.5">
                  <span className="text-[13px] font-semibold text-ink-2">{t("nameLabel")}</span>
                  <input
                    ref={nameRef}
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setError(null);
                    }}
                    autoComplete="username"
                    autoCapitalize="words"
                    enterKeyHint={pinsOff ? "go" : "next"}
                    maxLength={80}
                    placeholder={t("namePlaceholder")}
                    className="h-13 rounded-control border border-line-strong bg-surface px-4 text-[17px] font-semibold text-ink outline-none placeholder:font-normal placeholder:text-ink-3 focus:border-ink"
                  />
                </label>
                <motion.div animate={shake} className="mt-6 w-full">
                  {pinsOff ? (
                    <>
                      <button type="submit" className="flex h-13 w-full items-center justify-center rounded-full bg-action text-[16px] font-bold text-white" data-action="sign-in-no-pin">
                        {t("enter")}
                      </button>
                      {error && <p className="mt-3 text-center text-[14px] font-semibold text-danger-ink" role="alert">{error}</p>}
                    </>
                  ) : (
                    <PinPad onComplete={submit} error={error} />
                  )}
                </motion.div>
                {elsewhere && (
                  <Link href={PORTAL_PATH[elsewhere]} data-action="go-portal" className="mt-4 flex h-12 items-center justify-center rounded-full bg-season text-[15px] font-bold text-white">
                    {tp("portal", { name: tp(`name_${elsewhere}`) })} · {tp("goPortal")}
                  </Link>
                )}
              </form>
            </motion.section>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
}
