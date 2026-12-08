import "server-only";
import { getPool } from "@/db";
import { reconcileSaleDeductions } from "./stock";

/**
 * Background recovery of missed sale deductions (see reconcileSaleDeductions in stock.ts).
 * Started once per server process from src/instrumentation.ts: at start, then every 5 minutes.
 *
 * Only one run at a time, across every process sharing the database: an in-process flag skips a
 * tick while the previous one is still running, and a Postgres advisory lock (held on a dedicated
 * connection for the length of the run) skips it when another process is already reconciling.
 * Errors are logged and never thrown out of the timer.
 */

const LOCK_KEY = 4_186_201; // arbitrary, stable: "reconcile sale deductions"
export const RECONCILE_INTERVAL_MS = 5 * 60_000;

type JobState = { running: boolean; timer?: ReturnType<typeof setInterval>; lastRun?: { at: string; fixed: number } };
const g = globalThis as unknown as { __cafeflowReconcile?: JobState };
const state = (g.__cafeflowReconcile ??= { running: false });

export type ReconcileRun = { fixed: number; skipped: false; at: string } | { fixed: 0; skipped: true; at: string };

/** Runs reconcileSaleDeductions once unless another run holds the lock (then `skipped: true`). */
export async function runReconcileOnce(opts: { branchId?: number; days?: number } = {}): Promise<ReconcileRun> {
  const at = new Date().toISOString();
  if (state.running) return { fixed: 0, skipped: true, at };
  state.running = true;
  try {
    const client = await getPool().connect();
    try {
      const { rows } = await client.query<{ ok: boolean }>("select pg_try_advisory_lock($1) as ok", [LOCK_KEY]);
      if (!rows[0]?.ok) return { fixed: 0, skipped: true, at };
      try {
        const fixed = await reconcileSaleDeductions({ branchId: opts.branchId, days: opts.days ?? 2 });
        state.lastRun = { at, fixed };
        return { fixed, skipped: false, at };
      } finally {
        await client.query("select pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => null);
      }
    } finally {
      client.release();
    }
  } finally {
    state.running = false;
  }
}

/** The timer's tick: never throws. */
async function tick() {
  try {
    const run = await runReconcileOnce();
    if (!run.skipped && run.fixed > 0) console.warn(`[stock] reconcile: deducted ${run.fixed} order item(s) that had missed their sale deduction`);
  } catch (err) {
    console.error("[stock] reconcile job failed", err);
  }
}

/** Starts the job once per process (safe to call again, e.g. after a dev hot reload). */
export function startReconcileJob(intervalMs = RECONCILE_INTERVAL_MS): void {
  if (state.timer) return;
  state.timer = setInterval(tick, intervalMs);
  state.timer.unref?.();
  console.log(`[stock] reconcile job started (every ${Math.round(intervalMs / 60_000)} min)`);
  void tick();
}

/** Day end: orders left open from an earlier business day clear themselves (expireOldOrders), every 10 minutes. */
const dayEnd = globalThis as unknown as { __cafeflowDayEnd?: { timer?: ReturnType<typeof setInterval>; running?: boolean } };
export function startDayEndJob(intervalMs = 10 * 60_000): void {
  const st = (dayEnd.__cafeflowDayEnd ??= {});
  if (st.timer) return;
  const run = async () => {
    if (st.running) return;
    st.running = true;
    const client = await getPool().connect().catch(() => null);
    try {
      if (!client) return;
      const { rows } = await client.query<{ ok: boolean }>("select pg_try_advisory_lock($1) as ok", [DAY_END_LOCK]);
      if (!rows[0]?.ok) return;
      try {
        const { expireOldOrders } = await import("./orders");
        const done = await expireOldOrders();
        if (done.closed + done.cancelled > 0) console.log(`[orders] day end: closed ${done.closed}, cancelled ${done.cancelled} old order(s); ${done.left} partly paid left open`);
      } finally {
        await client.query("select pg_advisory_unlock($1)", [DAY_END_LOCK]).catch(() => null);
      }
    } catch (err) {
      console.error("[orders] day-end job failed", err);
    } finally {
      client?.release();
      st.running = false;
    }
  };
  st.timer = setInterval(run, intervalMs);
  st.timer.unref?.();
  void run();
}
const DAY_END_LOCK = 4_186_202;

export function stopReconcileJob(): void {
  if (state.timer) clearInterval(state.timer);
  state.timer = undefined;
}

export function lastReconcile() {
  return state.lastRun ?? null;
}
