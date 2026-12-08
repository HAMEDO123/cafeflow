import "server-only";
import { cookies } from "next/headers";
import { DEVICE_BRANCH_COOKIE } from "@/lib/portals";
import { listBranches } from "./menu";

/**
 * The branch this device belongs to: set by opening a branch link (/pos/midtown, /waiter/midtown),
 * so a till or a waiter's phone never asks for the branch again. It only chooses which sign-in is
 * shown; what someone may do is decided by their account at sign-in.
 */
export async function deviceBranch() {
  const slug = (await cookies()).get(DEVICE_BRANCH_COOKIE)?.value;
  return slug ? ((await listBranches()).find((b) => b.slug === slug) ?? null) : null;
}

/** An active store branch by its slug, or null. */
export async function branchOfLink(slug: string) {
  return (await listBranches()).find((b) => b.slug === slug) ?? null;
}
