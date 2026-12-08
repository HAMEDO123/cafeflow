"use client";

import { StaffSignIn, type SignInSite } from "@/components/ui/staff-sign-in";
import { unlockChime } from "@/components/waiter/chime";

/** Barista sign-in: the first tap also lets the screen ring for new orders. */
export function BarLogin({ sites, fixed }: { sites: SignInSite[]; fixed?: boolean }) {
  return <StaffSignIn app="bar" sites={sites} fixed={fixed} onGesture={unlockChime} />;
}
