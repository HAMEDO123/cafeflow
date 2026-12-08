import { clock } from "./attendance-math";

export type RequestWhat = { kind: "annual" | "sick" | "unpaid" | "departure"; fromDate: string; toDate: string; fromMin: number | null; toMin: number | null };

export const leaveDays = (r: Pick<RequestWhat, "fromDate" | "toDate">) => Math.round((Date.parse(r.toDate) - Date.parse(r.fromDate)) / 86_400_000) + 1;

/** "14:00 – 16:00" kept in reading order inside Arabic text. */
export const timeRange = (fromMin: number, toMin: number) => `\u2066${clock(fromMin)} – ${clock(toMin)}\u2069`;
