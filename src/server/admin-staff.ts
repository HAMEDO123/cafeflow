import "server-only";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branches, staff, type StaffRole } from "@/db/schema";
import { EXTRA_PORTALS, MAIN_PORTAL, portalsOf, type ExtraPortal } from "@/lib/portals";
import { hashSecret, normalizeName } from "./auth";
import { conflict, invalid, notFound } from "./errors";

/**
 * Admin: staff accounts. Owner only (checked by the route handlers). Staff are never deleted
 * (shifts and payments reference them); deactivate instead. PINs don't need to be unique: the
 * login screen picks the name first.
 */

export const STAFF_ROLE_VALUES = ["owner", "manager", "cashier", "waiter", "barista", "stock", "kitchen"] as const satisfies readonly StaffRole[];

const pin = z.string().regex(/^\d{4}$/, "PIN must be 4 digits");
const email = z.string().trim().toLowerCase().email().max(200);
const password = z.string().min(8).max(200);
/** Portals on top of the one their job has. */
const portals = z.array(z.enum(EXTRA_PORTALS)).max(EXTRA_PORTALS.length);

export const staffCreateSchema = z.object({
  name: z.string().trim().min(1).max(60),
  role: z.enum(STAFF_ROLE_VALUES),
  branchId: z.number().int().positive().nullable(),
  active: z.boolean().default(true),
  portals: portals.default([]),
  pin: pin.optional(),
  email: email.optional().or(z.literal("").transform(() => undefined)),
  password: password.optional().or(z.literal("").transform(() => undefined)),
});
export const staffPatchSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  role: z.enum(STAFF_ROLE_VALUES).optional(),
  branchId: z.number().int().positive().nullable().optional(),
  active: z.boolean().optional(),
  portals: portals.optional(),
  email: email.optional().or(z.literal("").transform(() => undefined)),
  password: password.optional().or(z.literal("").transform(() => undefined)),
});
export const resetPinSchema = z.object({ pin });

export type AdminStaff = {
  id: number;
  name: string;
  role: StaffRole;
  branchId: number | null;
  active: boolean;
  portals: string[];
  email: string | null;
  hasPin: boolean;
  createdAt: Date;
};

const columns = {
  id: staff.id,
  name: staff.name,
  role: staff.role,
  branchId: staff.branchId,
  active: staff.active,
  portals: staff.portals,
  email: staff.email,
  hasPin: sql<boolean>`${staff.pinHash} is not null`,
  createdAt: staff.createdAt,
};

export async function listStaff(): Promise<AdminStaff[]> {
  return db.select(columns).from(staff).orderBy(asc(staff.role), asc(staff.name));
}

async function getStaffRow(staffId: number): Promise<AdminStaff> {
  const [row] = await db.select(columns).from(staff).where(eq(staff.id, staffId));
  if (!row) throw notFound("staff", { staffId });
  return row;
}

async function assertBranch(branchId: number | null | undefined) {
  if (branchId == null) return;
  const [b] = await db.select({ id: branches.id }).from(branches).where(eq(branches.id, branchId));
  if (!b) throw invalid("invalid_input", "Unknown branch", { branchId });
}

async function assertEmailFree(value: string, exceptId?: number) {
  const [row] = await db
    .select({ id: staff.id })
    .from(staff)
    .where(and(sql`lower(${staff.email}) = ${value}`, exceptId ? ne(staff.id, exceptId) : sql`true`));
  if (row) throw conflict("email_taken", "This email is already used");
}

async function otherActiveOwners(exceptId: number): Promise<number> {
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(staff)
    .where(and(eq(staff.role, "owner"), eq(staff.active, true), ne(staff.id, exceptId)));
  return count;
}

/** Extra portals without repeats or the job's own one; none for an owner. */
const cleanPortals = (role: StaffRole, list: ExtraPortal[]): ExtraPortal[] => (role === "owner" ? [] : EXTRA_PORTALS.filter((p) => list.includes(p) && p !== MAIN_PORTAL[role]));

/**
 * People sign in by typed name, so two active people who can meet at the same portal and branch
 * must have different names (otherwise neither could sign in).
 */
async function assertNameFree(me: { id?: number; name: string; role: StaffRole; branchId: number | null; portals: readonly string[] }) {
  if (me.role === "owner") return;
  const mine = portalsOf(me.role, me.portals);
  const name = normalizeName(me.name);
  const rows = await db.select({ id: staff.id, name: staff.name, role: staff.role, branchId: staff.branchId, portals: staff.portals }).from(staff).where(eq(staff.active, true));
  const clash = rows.some(
    (r) => r.id !== me.id && r.role !== "owner" && normalizeName(r.name) === name && (r.branchId === null || me.branchId === null || r.branchId === me.branchId) && portalsOf(r.role, r.portals).some((p) => mine.includes(p)),
  );
  if (clash) throw conflict("staff_name_taken", "Someone with this name already signs in here");
}

export async function createStaff(input: z.infer<typeof staffCreateSchema>): Promise<AdminStaff> {
  await assertBranch(input.branchId);
  const isOwner = input.role === "owner";
  if (isOwner && (!input.email || !input.password)) throw invalid("owner_login_required", "Owners need an email and a password");
  if (!isOwner && !input.pin) throw invalid("pin_required", "Staff need a 4-digit PIN");
  if (isOwner && input.email) await assertEmailFree(input.email);
  const extra = cleanPortals(input.role, input.portals);
  if (input.active) await assertNameFree({ name: input.name, role: input.role, branchId: isOwner ? null : input.branchId, portals: extra });
  const [row] = await db
    .insert(staff)
    .values({
      name: input.name,
      role: input.role,
      branchId: isOwner ? null : input.branchId,
      active: input.active,
      portals: extra,
      pinHash: input.pin ? await hashSecret(input.pin) : null,
      email: isOwner ? input.email : null,
      passwordHash: isOwner && input.password ? await hashSecret(input.password) : null,
    })
    .returning({ id: staff.id });
  return getStaffRow(row.id);
}

/** `actorId` is the signed-in owner: they can't deactivate or demote themselves out of admin. */
export async function updateStaff(staffId: number, patch: z.infer<typeof staffPatchSchema>, actorId: number): Promise<AdminStaff> {
  const current = await getStaffRow(staffId);
  await assertBranch(patch.branchId);
  const role = patch.role ?? current.role;
  const active = patch.active ?? current.active;
  const losingOwner = current.role === "owner" && current.active && (role !== "owner" || !active);
  if (losingOwner) {
    if (staffId === actorId) throw conflict("cannot_demote_self", "You can't remove your own owner access");
    if ((await otherActiveOwners(staffId)) === 0) throw conflict("last_owner", "Keep at least one active owner");
  }
  const set: Partial<typeof staff.$inferInsert> = {};
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.role !== undefined) set.role = patch.role;
  if (patch.active !== undefined) set.active = patch.active;
  if (patch.branchId !== undefined) set.branchId = patch.branchId;
  if (role !== current.role || patch.portals !== undefined) set.portals = cleanPortals(role, (patch.portals ?? current.portals) as ExtraPortal[]);
  if (active) {
    const branchId = role === "owner" ? null : patch.branchId === undefined ? current.branchId : patch.branchId;
    await assertNameFree({ id: staffId, name: patch.name ?? current.name, role, branchId, portals: set.portals ?? current.portals });
  }
  if (role === "owner") {
    set.branchId = null;
    const nextEmail = patch.email ?? current.email;
    if (!nextEmail) throw invalid("owner_login_required", "Owners need an email and a password");
    if (patch.email) {
      await assertEmailFree(patch.email, staffId);
      set.email = patch.email;
    }
    if (patch.password) set.passwordHash = await hashSecret(patch.password);
    else if (current.role !== "owner") {
      // Becoming owner: must come with a password.
      const [row] = await db.select({ passwordHash: staff.passwordHash }).from(staff).where(eq(staff.id, staffId));
      if (!row?.passwordHash) throw invalid("owner_login_required", "Owners need an email and a password");
    }
  } else if (current.role === "owner") {
    // No longer an owner: drop the admin login.
    set.email = null;
    set.passwordHash = null;
  }
  // A new password or job ends the sessions signed with the old one.
  if (set.passwordHash !== undefined || role !== current.role) set.authChangedAt = new Date();
  if (Object.keys(set).length) await db.update(staff).set(set).where(eq(staff.id, staffId));
  return getStaffRow(staffId);
}

export async function resetStaffPin(staffId: number, newPin: string): Promise<AdminStaff> {
  const res = await db
    .update(staff)
    .set({ pinHash: await hashSecret(newPin), authChangedAt: new Date() })
    .where(eq(staff.id, staffId))
    .returning({ id: staff.id });
  if (!res.length) throw notFound("staff", { staffId });
  return getStaffRow(staffId);
}
