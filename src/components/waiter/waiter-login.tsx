"use client";

import { StaffSignIn, type SignInSite } from "@/components/ui/staff-sign-in";
import { unlockChime } from "./chime";

/** Waiter sign-in: pick the branch, then type name + PIN. The first tap also unlocks the chime. */
export function WaiterLogin({ sites, fixed }: { sites: SignInSite[]; fixed?: boolean }) {
  return <StaffSignIn app="waiter" sites={sites} fixed={fixed} onGesture={unlockChime} />;
}
