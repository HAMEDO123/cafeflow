import "server-only";
import { and, asc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { attendanceCommands, attendanceDevices, attendanceDeviceUsers, attendancePunches, type PunchSource } from "@/db/schema";
import type { Actor } from "./actor";
import { emit } from "./bus";
import { forbidden, notFound } from "./errors";
import { SERIAL_RE } from "./hr";

/**
 * ZKTeco "ADMS / Cloud Server" push protocol (also used by many ZK-based brands). The device calls
 * us over HTTP, so a branch needs internet but no port forwarding or PC:
 *   GET  /iclock/cdata?SN=..&options=all        hello: we answer with the settings
 *   POST /iclock/cdata?SN=..&table=ATTLOG       punches, one per line
 *   POST /iclock/cdata?SN=..&table=OPERLOG      enrolled users (names); templates are ignored
 *   GET  /iclock/getrequest?SN=..               the device asks for commands
 *   POST /iclock/devicecmd?SN=..                command results
 *
 * The protocol identifies a device only by its serial number, so: an unknown serial is listed for
 * the owner and its data is refused (the device keeps it and sends it again once accepted), and
 * passwords, cards, fingerprints, faces and photos are never stored.
 */

const MAX_PENDING = 20;
const CHUNK = 500;

type Device = typeof attendanceDevices.$inferSelect;
const text = (body: string, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** Devices send UTF-8, or windows-1256 on older Arabic firmware. */
export function decodeBody(buf: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("windows-1256").decode(buf);
  }
}

export type ParsedPunch = { code: string; at: Date };

/**
 * Punch lines from a device push, a USB export (attlog.dat) or a CSV:
 * "12<tab>2026-11-20 08:01:02<tab>0..." or "12,20/11/2026 08:01". Times are Amman time.
 */
export function parsePunches(body: string, now = Date.now()): ParsedPunch[] {
  const out: ParsedPunch[] = [];
  for (const line of body.split(/\r?\n/)) {
    const m = /^[\s"]*([A-Za-z0-9-]{1,24})["\s,;]+(?:(\d{4})[-/](\d{1,2})[-/](\d{1,2})|(\d{1,2})[-/](\d{1,2})[-/](\d{4}))["\sT,;]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AaPp])\.?[Mm]|\s*([صم])(?![\u0621-\u064a]))?/.exec(line);
    if (!m) continue;
    const p2 = (v: string) => v.padStart(2, "0");
    const [y, mo, d] = m[2] ? [m[2], m[3], m[4]] : [m[7], m[6], m[5]];
    const half = m[11] ? m[11].toLowerCase() : m[12] === "م" ? "p" : m[12] === "ص" ? "a" : null;
    const hour = half ? (Number(m[8]) % 12) + (half === "p" ? 12 : 0) : Number(m[8]);
    const iso = `${y}-${p2(mo)}-${p2(d)}T${p2(String(hour))}:${m[9]}:${m[10] ?? "00"}`;
    const at = new Date(`${iso}+03:00`);
    const ms = at.getTime();
    // A device whose clock is wrong must not create punches in the future or in 2000.
    if (Number.isNaN(ms) || ms < Date.UTC(2015, 0, 1) || ms > now + 24 * 3600_000) continue;
    out.push({ code: m[1], at });
  }
  return out;
}

/** Names of enrolled users: "USER PIN=12\tName=Ahmad\tPri=0\tPasswd=..." (everything else is dropped). */
export function parseUsers(body: string): { code: string; name: string | null }[] {
  const out = new Map<string, string | null>();
  for (const line of body.split(/\r?\n/)) {
    if (!/^USER\s/i.test(line)) continue;
    const code = /PIN=([A-Za-z0-9-]{1,24})(?=\t|\s|$)/i.exec(line)?.[1];
    if (!code) continue;
    const name = /Name=([^\t]*)/i.exec(line)?.[1]?.replace(/\0/g, "").trim().slice(0, 80);
    out.set(code, name || null);
  }
  return [...out].map(([code, name]) => ({ code, name }));
}

export async function storePunches(device: Device & { branchId: number }, rows: ParsedPunch[], source: PunchSource, createdBy: number | null = null): Promise<number> {
  let added = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK);
    const codes = [...new Set(part.map((p) => p.code))];
    await db
      .insert(attendanceDeviceUsers)
      .values(codes.map((code) => ({ deviceId: device.id, code })))
      .onConflictDoNothing();
    const users = await db
      .select()
      .from(attendanceDeviceUsers)
      .where(and(eq(attendanceDeviceUsers.deviceId, device.id), inArray(attendanceDeviceUsers.code, codes)));
    const owner = new Map(users.map((u) => [u.code, u.employeeId]));
    const res = await db
      .insert(attendancePunches)
      .values(part.map((p) => ({ branchId: device.branchId, deviceId: device.id, code: p.code, employeeId: owner.get(p.code) ?? null, at: p.at, source, createdBy })))
      .onConflictDoNothing()
      .returning({ id: attendancePunches.id });
    added += res.length;
  }
  if (added) emit({ type: "attendance.punch", branchId: device.branchId });
  return added;
}

async function storeUsers(device: Device, users: { code: string; name: string | null }[]) {
  for (let i = 0; i < users.length; i += CHUNK) {
    await db
      .insert(attendanceDeviceUsers)
      .values(users.slice(i, i + CHUNK).map((u) => ({ deviceId: device.id, code: u.code, name: u.name })))
      .onConflictDoUpdate({ target: [attendanceDeviceUsers.deviceId, attendanceDeviceUsers.code], set: { name: sql`coalesce(excluded.name, ${attendanceDeviceUsers.name})` } });
  }
}

/** The accepted device for this serial, or null (an unknown serial is recorded for the owner). */
async function identify(serial: string, ip: string | null): Promise<(Device & { branchId: number }) | null> {
  const [device] = await db.select().from(attendanceDevices).where(eq(attendanceDevices.serial, serial));
  if (!device) {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(attendanceDevices).where(isNull(attendanceDevices.branchId));
    // A full list drops the one not seen for longest, so junk can't hide a real new device.
    if (n >= MAX_PENDING) {
      await db.execute(sql`delete from attendance_devices d where d.id = (select id from attendance_devices where branch_id is null order by last_seen_at asc nulls first limit 1)
        and not exists (select 1 from attendance_punches p where p.device_id = d.id)`);
    }
    await db.insert(attendanceDevices).values({ serial, lastSeenAt: new Date(), lastIp: ip }).onConflictDoNothing();
    return null;
  }
  if (!device.lastSeenAt || Date.now() - device.lastSeenAt.getTime() > 30_000) {
    await db.update(attendanceDevices).set({ lastSeenAt: new Date(), lastIp: ip }).where(eq(attendanceDevices.id, device.id));
  }
  if (!device.active || device.branchId === null) return null;
  return { ...device, branchId: device.branchId };
}

export const MAX_BODY = 2 * 1024 * 1024;

/**
 * The stamp tells a device where to continue. Serials aren't secret, so a forged stamp could make a
 * device skip punches: at most every 12 hours (and after a restart) it is told to send everything
 * again. Repeats are ignored, so nothing is ever lost or doubled.
 */
const fullSync = new Map<number, number>();
function helloStamp(device: Device): string {
  if (Date.now() - (fullSync.get(device.id) ?? 0) < 12 * 3600_000) return device.stamp;
  fullSync.set(device.id, Date.now());
  return "0";
}

export async function handleIclock(req: Request, path: string[]): Promise<Response> {
  const url = new URL(req.url);
  const action = (path[0] ?? "").toLowerCase().replace(/\.aspx$/, "");
  if (action === "ping") return text("OK");
  if (!["cdata", "getrequest", "devicecmd"].includes(action)) return text("OK");

  const serial = url.searchParams.get("SN") ?? url.searchParams.get("sn") ?? "";
  if (!SERIAL_RE.test(serial)) return text("ERROR: bad serial", 400);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return text("ERROR: too large", 413);
  const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? null;
  const device = await identify(serial, ip?.slice(0, 60) ?? null);
  // Not "OK": the device keeps its punches and retries, so nothing is lost before it is accepted.
  if (!device) return text("ERROR: device not registered", 403);

  if (action === "cdata" && req.method === "GET") {
    return text(
      [
        `GET OPTION FROM: ${serial}`,
        `ATTLOGStamp=${helloStamp(device)}`,
        "OPERLOGStamp=0",
        "ATTPHOTOStamp=9999",
        "ErrorDelay=60",
        "Delay=15",
        "TransTimes=00:00;12:00",
        "TransInterval=1",
        "TransFlag=TransData AttLog\tOpLog\tEnrollUser\tChgUser",
        "TimeZone=3",
        "Realtime=1",
        "Encrypt=None",
        "",
      ].join("\r\n"),
    );
  }

  if (action === "cdata") {
    const buf = await req.arrayBuffer();
    if (buf.byteLength > MAX_BODY) return text("ERROR: too large", 413);
    const body = decodeBody(buf);
    const table = (url.searchParams.get("table") ?? "").toUpperCase();
    if (table === "ATTLOG") {
      const rows = parsePunches(body);
      await storePunches(device, rows, "device");
      const stamp = url.searchParams.get("Stamp");
      if (stamp && /^\d{1,10}$/.test(stamp)) await db.update(attendanceDevices).set({ stamp }).where(eq(attendanceDevices.id, device.id));
      return text(`OK: ${rows.length}`);
    }
    if (table === "OPERLOG" || table === "USERINFO") {
      const users = parseUsers(body);
      await storeUsers(device, users);
      return text(`OK: ${body.split(/\r?\n/).filter(Boolean).length}`);
    }
    return text("OK");
  }

  if (action === "getrequest") {
    const info = url.searchParams.get("INFO");
    if (info) await db.update(attendanceDevices).set({ firmware: info.split(",")[0].slice(0, 60) }).where(eq(attendanceDevices.id, device.id));
    const retry = new Date(Date.now() - 5 * 60_000);
    const pending = await db
      .select()
      .from(attendanceCommands)
      .where(and(eq(attendanceCommands.deviceId, device.id), isNull(attendanceCommands.doneAt), or(isNull(attendanceCommands.sentAt), lt(attendanceCommands.sentAt, retry))))
      .orderBy(asc(attendanceCommands.id))
      .limit(5);
    if (!pending.length) return text("OK");
    await db
      .update(attendanceCommands)
      .set({ sentAt: new Date() })
      .where(
        inArray(
          attendanceCommands.id,
          pending.map((c) => c.id),
        ),
      );
    return text(pending.map((c) => `C:${c.id}:${c.command}`).join("\n") + "\n");
  }

  // devicecmd: "ID=3&Return=0&CMD=DATA" (one per line)
  const raw = await req.arrayBuffer();
  if (raw.byteLength > 20_000) return text("ERROR: too large", 413);
  const body = decodeBody(raw);
  for (const line of body.split(/\r?\n/)) {
    const cmdId = Number(/(?:^|&)ID=(\d{1,9})(?:&|$)/.exec(line.trim())?.[1]);
    if (!cmdId) continue;
    await db
      .update(attendanceCommands)
      .set({ doneAt: new Date(), result: /Return=(-?\d+)/.exec(line)?.[1] ?? null })
      .where(and(eq(attendanceCommands.id, cmdId), eq(attendanceCommands.deviceId, device.id)));
  }
  return text("OK");
}

// --- file import (for a device that is offline or can't push) ----------------------

export const importSchema = z.object({ deviceId: z.number().int().positive(), text: z.string().min(1).max(MAX_BODY) });

export async function importPunches(actor: Actor, input: z.infer<typeof importSchema>) {
  if (actor.role !== "owner") throw forbidden("role_not_allowed");
  const [device] = await db.select().from(attendanceDevices).where(eq(attendanceDevices.id, input.deviceId));
  if (!device || device.branchId === null) throw notFound("device");
  const rows = parsePunches(input.text);
  const lines = input.text.split(/\r?\n/).filter((l) => l.trim()).length;
  const added = await storePunches({ ...device, branchId: device.branchId }, rows, "import", actor.staffId);
  return { lines, read: rows.length, added };
}
