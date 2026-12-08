import "server-only";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { jwtVerify, SignJWT } from "jose";
import { db, type DbOrTx } from "@/db";
import { posApprovals, staff } from "@/db/schema";
import { MANAGER_ROLES, type Actor } from "./actor";
import { verifyManagerPin } from "./auth";
import { AppError } from "./errors";

/**
 * Manager approval at the POS. The cashier asks a manager to type their PIN once
 * (POST /api/pos/approve); the server answers with a short-lived signed token that the
 * discount / refund endpoints accept once, from that cashier only. A manager signed in to the POS
 * needs no token.
 */

export type ApprovalAction = "discount" | "refund" | "void";
export type Approval = { managerId: number; managerName: string; action: ApprovalAction; branchId: number; jti?: string };

/** Approvals already spent (one PIN = one discount or refund). Kept for the token's lifetime. */
const g = globalThis as unknown as { __cafeflowApprovals?: Map<string, number> };
const used = (g.__cafeflowApprovals ??= new Map());

/** Spends the approval (throws when another request spent it first). */
export function spendApproval(a: Approval): void {
  if (!a.jti) return;
  for (const [k, t] of used) if (t < Date.now()) used.delete(k);
  if (used.has(a.jti)) throw new AppError("approval_invalid", 403, "Manager approval expired or invalid");
  used.set(a.jti, Date.now() + TTL_SECONDS * 1000);
}

const TTL_SECONDS = 15 * 60;
const TYP = "cafeflow-pos-approval";

function secret(): Uint8Array {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 16) throw new Error("SESSION_SECRET is missing or too short");
  return new TextEncoder().encode(value);
}

export async function issueApproval(pin: string, action: ApprovalAction, branchId: number, staffId: number): Promise<{ token: string; managerName: string; expiresAt: string }> {
  const manager = await verifyManagerPin(pin, branchId);
  const [row] = await db.select({ name: staff.name }).from(staff).where(eq(staff.id, manager.staffId));
  const managerName = row?.name ?? "";
  const token = await new SignJWT({ typ: TYP, action, branchId, name: managerName, for: staffId })
    .setJti(randomUUID())
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(manager.staffId))
    .setIssuedAt()
    .setExpirationTime(`${TTL_SECONDS}s`)
    .sign(secret());
  return { token, managerName, expiresAt: new Date(Date.now() + TTL_SECONDS * 1000).toISOString() };
}

/**
 * Resolves who approves `action` for this actor: the actor itself when it is a manager/owner,
 * otherwise a valid approval token is required (approval_required / approval_invalid).
 */
export async function requireApproval(actor: Actor, action: ApprovalAction, branchId: number, token?: string | null): Promise<Approval> {
  if (MANAGER_ROLES.includes(actor.role)) {
    return { managerId: actor.staffId, managerName: "", action, branchId };
  }
  if (!token) throw new AppError("approval_required", 403, "Manager approval required");
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
    if (payload.typ !== TYP || payload.action !== action || payload.branchId !== branchId || !payload.sub || !payload.jti || payload.for !== actor.staffId) throw new Error("mismatch");
    if (used.has(payload.jti)) throw new Error("used");
    return { managerId: Number(payload.sub), managerName: String(payload.name ?? ""), action, branchId, jti: payload.jti };
  } catch {
    throw new AppError("approval_invalid", 403, "Manager approval expired or invalid");
  }
}

export async function logApproval(
  entry: { approval: Approval; actor: Actor; orderId: string | null; amount: number; details?: Record<string, unknown> },
  tx: DbOrTx = db,
): Promise<void> {
  await tx.insert(posApprovals).values({
    branchId: entry.approval.branchId,
    action: entry.approval.action,
    orderId: entry.orderId,
    managerId: entry.approval.managerId,
    staffId: entry.actor.staffId,
    amount: entry.amount,
    details: entry.details ?? null,
  });
}
