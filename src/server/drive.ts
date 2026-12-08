import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { db, type DbOrTx } from "@/db";
import { branches, orders, shifts, type Branch } from "@/db/schema";
import { assertBranch, assertRole, CASH_ROLES, type Actor } from "./actor";
import { newTableToken } from "./admin-tables";
import { emit } from "./bus";
import { AppError, conflict, invalid, notFound } from "./errors";
import { businessDate } from "./time";

/**
 * Drive-thru: every branch has one QR code of its own (branches.drive_token), many phones order from
 * it at once, and each order gets a number. The owner sets it up; the cashier opens and closes it.
 * Orders themselves are in orders.ts (placeDriveOrder).
 */

// --- the phone -------------------------------------------------------------

const cookieName = (branchId: number) => `cafeflow_d_${branchId}`;

/** The id this phone got when it first opened the drive-thru page of the branch. */
export async function readDriveGuest(branchId: number): Promise<string | null> {
  const key = (await cookies()).get(cookieName(branchId))?.value ?? null;
  return key && /^[0-9a-f-]{36}$/i.test(key) ? key : null;
}

/** Reads it, or hands the phone a new one. */
export async function driveGuest(req: NextRequest, branchId: number): Promise<string> {
  const mine = await readDriveGuest(branchId);
  if (mine) return mine;
  const key = randomUUID();
  const https = req.headers.get("x-forwarded-proto") === "https" || req.nextUrl.protocol === "https:";
  (await cookies()).set(cookieName(branchId), key, { httpOnly: true, sameSite: "lax", secure: https, path: "/", maxAge: 60 * 60 * 24 * 30 });
  return key;
}

export async function driveBranch(token: string): Promise<Branch> {
  const [branch] = token ? await db.select().from(branches).where(eq(branches.driveToken, token)) : [];
  if (!branch || !branch.active || branch.kind !== "store") throw notFound("drive");
  return branch;
}

// --- too many orders from one place ----------------------------------------

const WINDOW_MS = 10 * 60_000;
const MAX_ORDERS = 25;
const g = globalThis as unknown as { __cafeflowDriveHits?: Map<string, number[]> };
const hits: Map<string, number[]> = (g.__cafeflowDriveHits ??= new Map());

/** A phone network puts many customers behind one address, so the limit only stops someone flooding the till. */
export function assertDriveRate(req: NextRequest, branchId: number): void {
  const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (!ip) return;
  const key = `${branchId}:${ip}`;
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((at) => now - at < WINDOW_MS);
  if (recent.length >= MAX_ORDERS) throw new AppError("drive_busy", 429, "Too many orders, try again in a few minutes");
  hits.set(key, [...recent, now]);
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v[v.length - 1] > WINDOW_MS) hits.delete(k);
}

// --- settings --------------------------------------------------------------

export const drivePatchSchema = z.object({ active: z.boolean().optional(), open: z.boolean().optional(), regenerateToken: z.boolean().optional() });
export const driveOpenSchema = z.object({ open: z.boolean() });

/** Someone is at the drive-thru window (an open drive-thru shift). Without them it takes no orders. */
export const driveTillOpen = async (branchId: number, tx: DbOrTx = db) => (await tx.$count(shifts, and(eq(shifts.branchId, branchId), eq(shifts.kind, "drive"), isNull(shifts.closedAt)))) > 0;
/** A counter (not drive-thru) till is open at the branch: someone can accept orders placed ahead. */
export const counterTillOpen = async (branchId: number, tx: DbOrTx = db) => (await tx.$count(shifts, and(eq(shifts.branchId, branchId), ne(shifts.kind, "drive"), isNull(shifts.closedAt)))) > 0;

const takingOrders = async (b: Pick<Branch, "id" | "driveActive" | "driveOpen">) => b.driveActive && b.driveOpen && (await driveTillOpen(b.id));
const changed = async (b: Branch) => void emit({ type: "drive.updated", branchId: b.id, open: await takingOrders(b) });

/** Tell the guests and the screen: the window opened or closed. */
export async function driveTillChanged(branchId: number) {
  const [b] = await db.select().from(branches).where(eq(branches.id, branchId));
  if (b?.driveActive) await changed(b);
}

/** Open drive-thru orders at a branch (the window can't close its shift while any are left). */
export const openDriveOrders = (branchId: number, tx: DbOrTx = db) => tx.$count(orders, and(eq(orders.branchId, branchId), eq(orders.type, "drive_thru"), inArray(orders.status, ["pending", "accepted", "ready", "served"])));

/** Owner: turn the branch's drive-thru on or off, or give it a new code (the printed one stops working). */
export async function updateDrive(branchId: number, patch: z.infer<typeof drivePatchSchema>): Promise<Branch> {
  const [branch] = await db.select().from(branches).where(eq(branches.id, branchId));
  if (!branch) throw notFound("branch", { branchId });
  if (!branch.active || branch.kind !== "store") throw invalid("invalid_input", "Only a store branch has a drive-thru");
  const set: Partial<Branch> = {};
  if (patch.active !== undefined) {
    set.driveActive = patch.active;
    set.driveOpen = patch.active; // switched on means taking orders; the cashier can close it
    if (patch.active && !branch.driveToken) set.driveToken = newTableToken();
    if (!patch.active && (await openDriveOrders(branchId)) > 0) throw conflict("drive_in_use", "Finish the open drive-thru orders first");
  }
  if (patch.open !== undefined) {
    if (!(set.driveActive ?? branch.driveActive)) throw invalid("drive_off", "This branch has no drive-thru");
    set.driveOpen = patch.open;
  }
  if (patch.regenerateToken) set.driveToken = newTableToken();
  if (!Object.keys(set).length) return branch;
  const [row] = await db.update(branches).set(set).where(eq(branches.id, branchId)).returning();
  await changed(row);
  return row;
}

/** The drive-thru cashier: take drive-thru orders now, or stop for a while. Orders already sent carry on. */
export async function setDriveOpen(actor: Actor, open: boolean): Promise<{ open: boolean }> {
  assertRole(actor, CASH_ROLES);
  if (actor.branchId === null) throw invalid("branch_required", "Choose a branch");
  assertBranch(actor, actor.branchId);
  if (actor.role === "cashier") {
    const [mine] = await db.select({ kind: shifts.kind }).from(shifts).where(and(eq(shifts.staffId, actor.staffId), isNull(shifts.closedAt)));
    if (mine?.kind !== "drive") throw conflict("drive_till_only", "Only the drive-thru cashier handles drive-thru orders");
  }
  const row = await updateDrive(actor.branchId, { open });
  return { open: row.driveOpen };
}


// --- the numbers screen ----------------------------------------------------

export type DriveBoard = { open: boolean; preparing: number[]; ready: number[] };

/** Public: numbers only. What is being made, and what can be picked up. */
export async function driveBoard(branch: Pick<Branch, "id" | "driveActive" | "driveOpen">): Promise<DriveBoard> {
  const rows = await db
    .select({ n: orders.driveNumber, status: orders.status })
    .from(orders)
    .where(and(eq(orders.branchId, branch.id), eq(orders.businessDate, businessDate()), eq(orders.type, "drive_thru"), inArray(orders.status, ["accepted", "ready", "served"])))
    .orderBy(sql`${orders.driveNumber}`);
  const pick = (ready: boolean) => rows.filter((r) => r.n !== null && (r.status !== "accepted") === ready).map((r) => r.n!);
  return { open: await takingOrders(branch), preparing: pick(false), ready: pick(true) };
}

// --- order ahead (pickup) --------------------------------------------------------------------------

export const pickupPatchSchema = z.object({ active: z.boolean().optional(), regenerateToken: z.boolean().optional() });

export async function pickupBranch(token: string): Promise<Branch> {
  const [branch] = token ? await db.select().from(branches).where(eq(branches.pickupToken, token)) : [];
  if (!branch || !branch.active || branch.kind !== "store") throw notFound("pickup");
  return branch;
}

/** Open pickup orders at a branch (ordering ahead can't be switched off while any are left). */
const openPickupOrders = (branchId: number) => db.$count(orders, and(eq(orders.branchId, branchId), eq(orders.type, "pickup"), inArray(orders.status, ["pending", "accepted", "ready", "served"])));

/** Owner: turn ordering ahead on or off for a branch, or give it a new link (the old one stops working). */
export async function updatePickup(branchId: number, patch: z.infer<typeof pickupPatchSchema>): Promise<Branch> {
  const [branch] = await db.select().from(branches).where(eq(branches.id, branchId));
  if (!branch) throw notFound("branch", { branchId });
  if (!branch.active || branch.kind !== "store") throw invalid("invalid_input", "Only a store branch takes orders ahead");
  const set: Partial<Branch> = {};
  if (patch.active !== undefined) {
    set.pickupActive = patch.active;
    if (patch.active && !branch.pickupToken) set.pickupToken = newTableToken();
    if (!patch.active && (await openPickupOrders(branchId)) > 0) throw conflict("pickup_in_use", "Finish the open pickup orders first");
  }
  if (patch.regenerateToken) set.pickupToken = newTableToken();
  if (!Object.keys(set).length) return branch;
  const [row] = await db.update(branches).set(set).where(eq(branches.id, branchId)).returning();
  return row;
}
