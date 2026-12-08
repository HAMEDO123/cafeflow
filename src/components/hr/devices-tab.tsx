"use client";

import { Fingerprint, Pencil, Plus, RefreshCw, Upload } from "@/components/ui/icons";
import { useRef, useState } from "react";
import { Check, IconButton, useAdminApi } from "@/components/admin/ui";
import { Badge, Button, Dialog, Input, useToast } from "@/components/ui";
import { hrDict } from "@/i18n/dictionaries/hr";
import { useT } from "@/i18n/client";
import type { DeviceView } from "@/server/hr";
import { isOnline, SiteSelect, useSiteName, useWhen, type Site } from "./shared";

export function DevicesTab({ devices, sites, server, now }: { devices: DeviceView[]; sites: Site[]; server: string; now: number }) {
  const t = useT(hrDict);
  const siteName = useSiteName(sites);
  const when = useWhen();
  const toast = useToast();
  const { call, busy } = useAdminApi();
  const [editing, setEditing] = useState<DeviceView | "new" | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const [importTo, setImportTo] = useState<number | null>(null);
  const pending = devices.filter((d) => d.branchId === null);
  const known = devices.filter((d) => d.branchId !== null);

  const upload = async (f: File | undefined) => {
    if (!f || importTo === null) return;
    const lines = (await f.text()).split(/\r?\n/).filter((l) => l.trim());
    if (file.current) file.current.value = "";
    const sum = { lines: 0, read: 0, added: 0 };
    // In parts, so a file with years of punches goes through whole.
    for (let i = 0; i < lines.length; i += 10_000) {
      const last = i + 10_000 >= lines.length;
      const res = await call<typeof sum>("/api/hr/import", { body: { deviceId: importTo, text: lines.slice(i, i + 10_000).join("\n") }, refresh: last });
      if (!res) return;
      sum.lines += res.lines;
      sum.read += res.read;
      sum.added += res.added;
    }
    if (sum.read === 0) toast.error(t("importBad"));
    else toast.success(t("importDone", sum));
  };

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-tile border border-line bg-surface p-4 md:p-5">
        <h2 className="text-base font-bold">{t("howTitle")}</h2>
        <p className="mt-0.5 text-sm text-ink-3">{t("devicesHint")}</p>
        <ol className="mt-3 flex list-decimal flex-col gap-1.5 ps-5 text-[15px] text-ink-2">
          <li>{t("how1")}</li>
          <li>
            {t("how2")}{" "}
            <code dir="ltr" className="rounded-control bg-control px-2 py-0.5 text-ink select-all">
              {server}
            </code>
          </li>
          <li>{t("how3")}</li>
          <li>{t("how4")}</li>
          <li>{t("how5")}</li>
        </ol>
        <p className="mt-3 text-xs text-ink-3">{t("howModels")}</p>
      </section>

      {pending.length > 0 && (
        <section className="overflow-hidden rounded-tile border border-season/50 bg-surface">
          <header className="border-b border-line px-4 py-3 md:px-5">
            <h2 className="text-base font-bold">{t("pendingTitle")}</h2>
            <p className="mt-0.5 text-xs text-ink-3">{t("pendingHint")}</p>
          </header>
          <ul className="divide-y divide-line">
            {pending.map((d) => (
              <li key={d.id} data-pending={d.serial} className="flex flex-wrap items-center gap-3 px-4 py-3 md:px-5">
                <Fingerprint className="size-5 text-season-ink" aria-hidden />
                <div className="min-w-44 flex-1">
                  <p className="tabular font-semibold" dir="ltr">
                    {d.serial}
                  </p>
                  <p className="text-xs text-ink-3">{d.lastSeenAt ? t("deviceLast", { at: when(d.lastSeenAt) }) : t("never")}</p>
                </div>
                <Button size="sm" onClick={() => setEditing(d)} data-action="accept-device">
                  {t("accept")}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="overflow-hidden rounded-tile border border-line bg-surface">
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 md:px-5">
          <h2 className="text-base font-bold">{t("tab_devices")}</h2>
          <Button size="sm" variant="secondary" start={<Plus className="size-4" aria-hidden />} onClick={() => setEditing("new")} data-action="new-device">
            {t("addDevice")}
          </Button>
        </header>
        {known.length === 0 ? (
          <p className="py-10 text-center text-sm text-ink-3">{t("noDevices")}</p>
        ) : (
          <ul className="divide-y divide-line">
            {known.map((d) => {
              const on = isOnline(d.lastSeenAt, now);
              return (
                <li key={d.id} data-device={d.serial} className="flex flex-wrap items-center gap-3 px-4 py-3 md:px-5">
                  <div className="min-w-52 flex-1">
                    <p className="font-semibold">
                      {siteName(d.branchId)} {d.name && <span className="font-normal text-ink-3">· {d.name}</span>}
                    </p>
                    <p className="tabular text-xs text-ink-3">
                      <bdi dir="ltr">{d.serial}</bdi>
                      {" · "}
                      {[d.lastSeenAt ? t("deviceLast", { at: when(d.lastSeenAt) }) : t("never"), d.lastPunchAt ? t("lastPunch", { at: when(d.lastPunchAt) }) : null, t("usersN", { n: d.users })].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <Badge tone={!d.active ? "neutral" : on ? "success" : "warning"}>{!d.active ? t("disabled") : on ? t("online") : t("offline")}</Badge>
                  <div className="flex">
                    <IconButton label={t("sync")} disabled={busy || !d.active} onClick={() => call(`/api/hr/devices/${d.id}/sync`, { method: "POST", success: t("syncDone") })}>
                      <RefreshCw className="size-4" aria-hidden />
                    </IconButton>
                    <IconButton
                      label={t("importFile")}
                      disabled={busy}
                      onClick={() => {
                        setImportTo(d.id);
                        file.current?.click();
                      }}
                    >
                      <Upload className="size-4" aria-hidden />
                    </IconButton>
                    <IconButton label={`${t("editDevice")} · ${d.serial}`} onClick={() => setEditing(d)}>
                      <Pencil className="size-4" aria-hidden />
                    </IconButton>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <input ref={file} type="file" accept=".dat,.txt,.csv" hidden onChange={(e) => void upload(e.target.files?.[0])} />
      {editing && <DeviceDialog key={editing === "new" ? "new" : editing.id} device={editing === "new" ? null : editing} sites={sites} onClose={() => setEditing(null)} />}
    </div>
  );
}

function DeviceDialog({ device, sites, onClose }: { device: DeviceView | null; sites: Site[]; onClose: () => void }) {
  const t = useT(hrDict);
  const { call, busy } = useAdminApi();
  const pending = device !== null && device.branchId === null;
  const [serial, setSerial] = useState(device?.serial ?? "");
  const [name, setName] = useState(device?.name ?? "");
  const [site, setSite] = useState<number | null>(device?.branchId ?? null);
  const [active, setActive] = useState(device?.active ?? true);
  return (
    <Dialog
      open
      onClose={onClose}
      title={pending ? t("accept") : device ? t("editDevice") : t("addDevice")}
      footer={
        <Button
          block
          loading={busy}
          disabled={site === null || !/^[A-Za-z0-9_-]{4,40}$/.test(serial.trim())}
          data-action="save-device"
          onClick={async () => {
            const ok = device
              ? await call(`/api/hr/devices/${device.id}`, { method: "PATCH", body: { name: name.trim(), branchId: site, active: pending ? true : active }, success: t("saved") })
              : await call("/api/hr/devices", { body: { serial: serial.trim(), name: name.trim(), branchId: site }, success: t("saved") });
            if (ok) onClose();
          }}
        >
          {pending ? t("accept") : t("save")}
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <Input label={t("serial")} value={serial} disabled={device !== null} dir="ltr" maxLength={40} onChange={(e) => setSerial(e.target.value)} />
        {pending && <p className="text-xs text-ink-3">{t("pendingHint")}</p>}
        <SiteSelect label={t("branch")} sites={sites} value={site} emptyLabel="—" onChange={setSite} />
        <Input label={t("deviceName")} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        {device && !pending && <Check checked={active} onChange={setActive} label={t("deviceActive")} />}
      </div>
    </Dialog>
  );
}
