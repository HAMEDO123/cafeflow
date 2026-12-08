/** Jobs offered for an employee. Stored by key so each language shows its own name; anything else is free text. */
export const JOBS = ["manager", "shift_lead", "cashier", "barista", "waiter", "stock", "baker", "kitchen", "cleaner", "driver", "accountant"] as const;
export type Job = (typeof JOBS)[number];

export const isJob = (v: string | null | undefined): v is Job => (JOBS as readonly string[]).includes(v ?? "");

/** The job's name in the current language, or the text as it was typed. */
export const jobLabel = (t: (key: `job_${Job}`) => string, value: string | null): string | null => (isJob(value) ? t(`job_${value}`) : value);
