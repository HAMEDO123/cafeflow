"use client";

import { Check, Copy, QrCode } from "@/components/ui/icons";
import { motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { unpinDevice } from "@/components/portal/pin-device";
import { PortalIcon } from "@/components/portal/portal-meta";
import { Button, Dialog, useToast } from "@/components/ui";
import { adminDict } from "@/i18n/dictionaries/admin";
import { portalsDict } from "@/i18n/dictionaries/portals";
import { pick } from "@/i18n/config";
import { useLocale, useT } from "@/i18n/client";
import { fadeUp, stagger } from "@/lib/motion";
import { IconButton } from "./ui";

export type DeviceLink = { portal: "pos" | "waiter" | "bar"; url: string; svg: string };
export type DeviceLinkBranch = { id: number; nameAr: string; nameEn: string; links: DeviceLink[] };

/** Every branch's own links: opened once on the till and on the waiter's device, they stay on that branch. */
export function DeviceLinks({ branches, pinned }: { branches: DeviceLinkBranch[]; pinned: { nameAr: string; nameEn: string } | null }) {
  const t = useT(adminDict);
  const tp = useT(portalsDict);
  const { locale } = useLocale();
  const router = useRouter();
  const toast = useToast();
  const [copied, setCopied] = useState<string | null>(null);
  const [qr, setQr] = useState<{ title: string; link: DeviceLink } | null>(null);

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(url);
      setTimeout(() => setCopied((c) => (c === url ? null : c)), 1800);
    } catch {
      toast.info(url); // no clipboard on plain http: show it to copy by hand
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="rounded-tile border border-line bg-surface px-4 py-3 text-sm text-ink-2 md:px-5">{t("deviceLinksHint")}</p>
      {pinned && (
        <div className="flex flex-wrap items-center gap-3 rounded-tile border border-season/50 bg-season-soft px-4 py-2.5 text-sm font-semibold text-season-ink md:px-5">
          <span className="flex-1">{t("thisDevicePinned", { branch: pick(pinned, "name", locale) })}</span>
          <Button
            size="sm"
            variant="secondary"
            data-action="unpin"
            onClick={() => {
              unpinDevice();
              router.refresh();
            }}
          >
            {t("unpinDevice")}
          </Button>
        </div>
      )}
      <motion.div variants={stagger(0.04)} initial="hidden" animate="show" className="grid items-start gap-4 lg:grid-cols-2">
        {branches.map((b) => (
          <motion.section key={b.id} variants={fadeUp} data-device-branch={b.id} className="overflow-hidden rounded-tile border border-line bg-surface">
            <h2 className="border-b border-line px-4 py-3 text-base font-bold md:px-5">{pick(b, "name", locale)}</h2>
            <ul className="divide-y divide-line">
              {b.links.map((l) => (
                <li key={l.portal} className="flex items-center gap-3 px-4 py-2.5 md:px-5">
                  <PortalIcon portal={l.portal} className="size-9 rounded-[10px]" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-semibold">{t("deviceOf", { name: tp(`name_${l.portal}`) })}</p>
                    <a href={l.url} target="_blank" rel="noreferrer" data-device-link={l.portal} className="block truncate text-xs text-ink-3 hover:text-ink hover:underline">
                      <bdi dir="ltr">{l.url.replace(/^https?:\/\//, "")}</bdi>
                    </a>
                  </div>
                  <IconButton label={t("copyLink")} onClick={() => copy(l.url)}>
                    {copied === l.url ? <Check className="size-4 text-success-ink" aria-hidden /> : <Copy className="size-4" aria-hidden />}
                  </IconButton>
                  <IconButton label={t("showQr")} onClick={() => setQr({ title: `${t("deviceOf", { name: tp(`name_${l.portal}`) })} · ${pick(b, "name", locale)}`, link: l })}>
                    <QrCode className="size-4" aria-hidden />
                  </IconButton>
                </li>
              ))}
            </ul>
          </motion.section>
        ))}
      </motion.div>
      {qr && (
        <Dialog open onClose={() => setQr(null)} title={qr.title}>
          <div className="mx-auto w-full max-w-[280px] rounded-card bg-white p-3" dangerouslySetInnerHTML={{ __html: qr.link.svg }} />
          <p className="mt-3 text-center text-sm text-ink-2">{t("qrScanHint")}</p>
          <p className="mt-1 text-center text-xs break-all text-ink-3 select-all" dir="ltr">
            {qr.link.url}
          </p>
        </Dialog>
      )}
    </div>
  );
}
