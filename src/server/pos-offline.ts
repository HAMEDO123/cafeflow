import "server-only";
import { constants, generateKeyPairSync, privateDecrypt } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { db } from "@/db";
import { posApprovals, settings, staff, type StaffRole } from "@/db/schema";
import { assertRole, CASH_ROLES, MANAGER_ROLES, type Actor } from "./actor";
import { AppError, conflict } from "./errors";
import { insertOfflineRefund, insertOfflineSale, type OfflineApproval, type OfflineRefundResult, type OfflineSaleResult } from "./orders";
import { getOpenShift } from "./shifts";

/**
 * Offline till. While the cashier has an open counter shift, the till keeps a signed "offline pass"
 * naming the cashier, the shift and the branch. Sales (and refunds) made with no connection are kept
 * on the device and uploaded later with that pass, even if the cashier signed out or someone else
 * signed in meanwhile, so nothing taken from or given back out of the drawer is lost. The pass can
 * only add to that one shift.
 *
 * Manager approval offline: the till can't check a PIN with no connection. The manager types it
 * anyway; the till encrypts it with this server's public key (only the server can read it, not the
 * cashier) together with a one-time id, and the server checks it on upload. A wrong or missing PIN
 * doesn't undo what happened at the till (the money moved): it is recorded and flagged
 * (pos_approvals.details.approved = false), and the order shows it at the till.
 */

const AUDIENCE = "cafeflow-pos-offline";
/** Long enough for a weekend without a connection; a sale older than that is refused. */
const PASS_TTL_SECONDS = 7 * 24 * 3600;
const PIN_KEY_SETTING = "offline_pin_key";

function secret(): Uint8Array {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 16) throw new Error("SESSION_SECRET is missing or too short (see .env.local)");
  return new TextEncoder().encode(value);
}

// ------------------------------------------------------------------ PIN key

type PinKey = { publicKey: string; privateKey: string };
const g = globalThis as unknown as { __cafeflowPinKey?: PinKey };

/** The server's key pair for offline PINs, made once and kept in settings (so a restart can still read old ones). */
async function pinKey(): Promise<PinKey> {
  if (g.__cafeflowPinKey) return g.__cafeflowPinKey;
  const read = async () => (await db.select({ value: settings.value }).from(settings).where(eq(settings.key, PIN_KEY_SETTING)))[0]?.value as PinKey | undefined;
  let key = await read();
  if (!key) {
    const pair = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "der" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
    // Two servers making one at once: the first one stored wins, everyone reads that one back.
    await db.insert(settings).values({ key: PIN_KEY_SETTING, value: { publicKey: pair.publicKey.toString("base64"), privateKey: pair.privateKey } }).onConflictDoNothing();
    key = await read();
  }
  if (!key) throw new Error("offline PIN key missing");
  g.__cafeflowPinKey = key;
  return key;
}

type SealedPin = { pin: string; nonce: string; action: string };

function openPin(sealed: string, key: PinKey): SealedPin | null {
  try {
    const plain = privateDecrypt({ key: key.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(sealed, "base64")).toString("utf8");
    const v = JSON.parse(plain) as Partial<SealedPin>;
    if (typeof v.pin !== "string" || !/^\d{4,6}$/.test(v.pin) || typeof v.nonce !== "string" || v.nonce.length < 8 || typeof v.action !== "string") return null;
    return v as SealedPin;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ pass

export type OfflinePass = { token: string; shiftId: number; expiresAt: string; /** The server's public key for PINs typed offline (SPKI, base64). */ pinKey: string };
type PassOwner = { staffId: number; shiftId: number; branchId: number; role: StaffRole };

/** The pass for the actor's open counter shift (none for the drive-thru window: it sells only to cars). */
export async function issueOfflinePass(actor: Actor): Promise<OfflinePass | null> {
  assertRole(actor, CASH_ROLES);
  const shift = await getOpenShift(actor.staffId);
  if (!shift || shift.kind !== "counter" || actor.branchId === null || shift.branchId !== actor.branchId) return null;
  const expires = Math.floor(Date.now() / 1000) + PASS_TTL_SECONDS;
  const token = await new SignJWT({ shiftId: shift.id, branchId: shift.branchId, role: actor.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(actor.staffId))
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(expires)
    .sign(secret());
  return { token, shiftId: shift.id, expiresAt: new Date(expires * 1000).toISOString(), pinKey: (await pinKey()).publicKey };
}

export async function readOfflinePass(token: string): Promise<PassOwner> {
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"], audience: AUDIENCE });
    const staffId = Number(payload.sub);
    const shiftId = Number(payload.shiftId);
    const branchId = Number(payload.branchId);
    if (![staffId, shiftId, branchId].every((n) => Number.isInteger(n) && n > 0)) throw new Error("bad pass");
    const role = (typeof payload.role === "string" ? payload.role : "cashier") as StaffRole;
    return { staffId, shiftId, branchId, role };
  } catch {
    throw new AppError("offline_pass_invalid", 401, "The offline pass is not valid");
  }
}

// ------------------------------------------------------------------ approval

const APPROVAL_TYP = "cafeflow-pos-approval";

/**
 * Who approved an offline discount or refund. A manager at the till approves it themselves. Otherwise
 * either an approval token the server gave before the connection went (checked as of when it was used),
 * or a PIN typed offline (sealed, one-time, for this action). Never throws: a failed check is recorded.
 */
export async function checkOfflineApproval(
  owner: PassOwner,
  action: "discount" | "refund",
  input: { token?: string | null; pin?: string | null } | null | undefined,
  at: Date,
): Promise<OfflineApproval> {
  if (MANAGER_ROLES.includes(owner.role)) return { managerId: owner.staffId, approved: true, how: "self" };
  if (input?.token) {
    try {
      const { payload } = await jwtVerify(input.token, secret(), { algorithms: ["HS256"], currentDate: at });
      if (payload.typ === APPROVAL_TYP && payload.action === action && payload.branchId === owner.branchId && payload.for === owner.staffId && payload.sub) {
        return { managerId: Number(payload.sub), approved: true, how: "token" };
      }
    } catch {
      /* falls through to "not approved" */
    }
    return { managerId: null, approved: false, how: "token" };
  }
  if (!input?.pin) return { managerId: null, approved: false, how: "none" };
  const sealed = openPin(input.pin, await pinKey());
  if (!sealed || sealed.action !== action) return { managerId: null, approved: false, how: "pin" };
  // One typed PIN approves one thing: the same sealed PIN copied onto another sale doesn't count.
  const [seen] = await db.select({ id: posApprovals.id }).from(posApprovals).where(sql`${posApprovals.details}->>'nonce' = ${sealed.nonce}`).limit(1);
  if (seen) return { managerId: null, approved: false, how: "pin", nonce: sealed.nonce };
  const managers = await db
    .select({ id: staff.id, pinHash: staff.pinHash })
    .from(staff)
    .where(and(eq(staff.active, true), or(eq(staff.role, "manager"), eq(staff.role, "owner")), or(isNull(staff.branchId), eq(staff.branchId, owner.branchId))));
  for (const m of managers) {
    if (m.pinHash && (await bcrypt.compare(sealed.pin, m.pinHash))) return { managerId: m.id, approved: true, how: "pin", nonce: sealed.nonce };
  }
  return { managerId: null, approved: false, how: "pin", nonce: sealed.nonce };
}

// ------------------------------------------------------------------ uploads

const id = z.number().int().positive();
const fils = z.number().int().min(0).max(10_000_000);
const name = z.string().trim().min(1).max(200);
const sizeSnapshot = z.object({ id, nameAr: name, nameEn: name, price: fils });
const optionSnapshot = z.object({ id, groupId: id, groupNameAr: name, groupNameEn: name, nameAr: name, nameEn: name, price: fils });
const rule = z.object({ kind: z.enum(["amount", "percent"]), value: z.number().positive().max(10_000_000) }).refine((r) => r.kind !== "percent" || r.value <= 100, "percent over 100");
const approval = z.object({ token: z.string().max(2000).nullable().optional(), pin: z.string().max(1000).nullable().optional() }).nullable().optional();

export const offlineSaleSchema = z.object({
  pass: z.string().min(20).max(2000),
  clientId: z.string().uuid(),
  localNumber: z.string().trim().min(1).max(20),
  soldAt: z.string().datetime({ offset: true }),
  note: z.string().max(300).nullable().optional(),
  lines: z
    .array(
      z.object({
        productId: id,
        sizeId: id.nullable(),
        optionIds: z.array(id).max(40),
        qty: z.number().int().min(1).max(99),
        note: z.string().max(200).nullable(),
        unitPrice: fils,
        nameAr: name,
        nameEn: name,
        size: sizeSnapshot.nullable(),
        options: z.array(optionSnapshot).max(40),
      }),
    )
    .min(1)
    .max(100),
  /** Line discounts point at lines by their position in `lines`. */
  discounts: z.object({ lines: z.array(rule.and(z.object({ index: z.number().int().min(0).max(99) }))).max(100), order: rule.nullable() }).optional(),
  approval,
  payment: z.object({ method: z.enum(["cash", "card"]), tendered: fils.optional() }),
});

export type OfflineSaleBody = z.infer<typeof offlineSaleSchema>;

const notTooOld = (at: Date) => {
  if (Date.now() - at.getTime() > PASS_TTL_SECONDS * 1000) throw conflict("offline_too_old", "This offline sale is too old to upload");
};

/** Records one uploaded offline sale (see insertOfflineSale). Safe to send again. */
export async function syncOfflineSale(body: OfflineSaleBody): Promise<OfflineSaleResult> {
  const owner = await readOfflinePass(body.pass);
  const soldAt = new Date(body.soldAt);
  notTooOld(soldAt);
  const discounts = body.discounts && (body.discounts.lines.length > 0 || body.discounts.order) ? body.discounts : undefined;
  if (discounts) for (const l of discounts.lines) if (l.index >= body.lines.length) throw new AppError("invalid_discount", 422, "Line discount points past the lines");
  return insertOfflineSale(owner, {
    clientId: body.clientId,
    localNumber: body.localNumber,
    soldAt,
    note: body.note?.trim() || null,
    lines: body.lines.map((l) => ({ ...l, note: l.note?.trim() || null })),
    discounts,
    approval: discounts ? await checkOfflineApproval(owner, "discount", body.approval, soldAt) : undefined,
    payment: body.payment,
  });
}

export const offlineRefundSchema = z
  .object({
    pass: z.string().min(20).max(2000),
    clientId: z.string().uuid(),
    orderId: z.string().uuid(),
    /** Items by their server id (an order the till loaded online)… */
    itemIds: z.array(id).max(200).optional(),
    /** …or by their position (a sale the till made offline, whose items had no ids yet). */
    lineIndexes: z.array(z.number().int().min(0).max(99)).max(100).optional(),
    amount: z.number().int().positive().max(10_000_000).optional(),
    reason: z.string().max(200).nullable().optional(),
    at: z.string().datetime({ offset: true }),
    approval,
  })
  .refine((b) => (b.itemIds?.length ?? 0) > 0 || (b.lineIndexes?.length ?? 0) > 0 || b.amount !== undefined, { message: "itemIds, lineIndexes or amount" });

export type OfflineRefundBody = z.infer<typeof offlineRefundSchema>;

/** Records one refund given offline (see insertOfflineRefund). Safe to send again. */
export async function syncOfflineRefund(body: OfflineRefundBody): Promise<OfflineRefundResult> {
  const owner = await readOfflinePass(body.pass);
  const at = new Date(body.at);
  notTooOld(at);
  return insertOfflineRefund(owner, {
    clientId: body.clientId,
    orderId: body.orderId,
    itemIds: body.itemIds,
    lineIndexes: body.lineIndexes,
    amount: body.amount,
    reason: body.reason?.trim() || null,
    at,
    approval: await checkOfflineApproval(owner, "refund", body.approval, at),
  });
}
