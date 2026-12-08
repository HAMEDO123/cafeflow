/**
 * What a guest can say about an order. Each issue belongs to an area, so the branch manager sees
 * at a glance whether it went wrong at the bar (what was made), in the service (time, staff),
 * in the place, or with the price.
 */
export const FEEDBACK_AREAS = ["bar", "service", "place", "value"] as const;
export type FeedbackArea = (typeof FEEDBACK_AREAS)[number];

export const FEEDBACK_ISSUES = {
  taste: "bar",
  wrong: "bar",
  temp: "bar",
  slow: "service",
  staff: "service",
  clean: "place",
  price: "value",
} as const satisfies Record<string, FeedbackArea>;
export type FeedbackIssue = keyof typeof FEEDBACK_ISSUES;
export const ISSUE_KEYS = Object.keys(FEEDBACK_ISSUES) as FeedbackIssue[];

export const FEEDBACK_PRAISE = ["taste", "fast", "staff", "place"] as const;
export type FeedbackPraise = (typeof FEEDBACK_PRAISE)[number];

/** 1-3 stars asks what went wrong; 4-5 asks what they liked. */
export const isLow = (rating: number) => rating <= 3;

/** Waiting longer than this (minutes, order to ready) is shown as slow. */
export const SLOW_MINUTES = 15;

export const areaOf = (issue: string): FeedbackArea | null => (issue in FEEDBACK_ISSUES ? FEEDBACK_ISSUES[issue as FeedbackIssue] : null);
