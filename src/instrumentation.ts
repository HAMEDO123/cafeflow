/**
 * Next.js instrumentation: runs once when a server process starts.
 * Starts the job that recovers missed sale deductions (at start, then every 5 minutes).
 * Set CAFEFLOW_RECONCILE=off to disable it (e.g. for a one-off script process).
 *
 * The Node-only code lives in instrumentation-node.ts and is imported inside the
 * NEXT_RUNTIME === "nodejs" check, so the edge bundle never pulls in pg.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startJobs } = await import("./instrumentation-node");
    await startJobs();
  }
}
