/**
 * Shared motion presets for motion/react (see "Global rules" in design/UI-DIRECTION.md).
 * Animate only transform and opacity. Reduced motion is handled globally by
 * <MotionConfig reducedMotion="user"> in src/app/providers.tsx.
 *
 *   import { motion } from "motion/react";
 *   import { spring, fadeUp, stagger } from "@/lib/motion";
 *   <motion.button whileTap={{ scale: 0.96 }} transition={spring.press} />
 */
import type { Transition, Variants } from "motion/react";

export const spring = {
  /** Buttons, chips, steppers: snappy. */
  press: { type: "spring", stiffness: 400, damping: 30 },
  /** Pop / bump (cart count, + morphing into a stepper). */
  pop: { type: "spring", stiffness: 500, damping: 22 },
  /** Sheets, drawers, full-screen views: softer. */
  sheet: { type: "spring", stiffness: 260, damping: 32 },
  /** Sliding thumbs (segmented controls, toggles). */
  thumb: { type: "spring", stiffness: 500, damping: 38 },
} satisfies Record<string, Transition>;

/** Card entrance: fade + rise. Use with `stagger` on the parent. */
export const fadeUp: Variants = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { type: "spring", stiffness: 300, damping: 30 } },
};

/** Parent variants that stagger children (70 ms like the Noir prototype). */
export const stagger = (step = 0.07, delay = 0): Variants => ({
  hidden: {},
  show: { transition: { staggerChildren: step, delayChildren: delay } },
});

export const fade: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1 },
};
