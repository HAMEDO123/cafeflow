"use client";

import { StaffSignIn, type SignInSite } from "@/components/ui/staff-sign-in";
import { Clock } from "./clock";
import { unlockAudio } from "./lib/sound";

/** Cashier sign-in: the first tap also unlocks the sounds. */
export function LoginScreen({ sites, fixed }: { sites: SignInSite[]; fixed?: boolean }) {
  return <StaffSignIn app="pos" sites={sites} fixed={fixed} onGesture={unlockAudio} headerExtra={<Clock />} />;
}
