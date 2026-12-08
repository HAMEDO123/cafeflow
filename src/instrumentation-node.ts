/** Node-runtime part of instrumentation.ts: background jobs started once per server process. */
export async function startJobs() {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.CAFEFLOW_RECONCILE === "off") return;
  try {
    const { startDayEndJob, startReconcileJob } = await import("./server/stock-jobs");
    startReconcileJob();
    startDayEndJob();
  } catch (err) {
    console.error("[stock] could not start the reconcile job", err);
  }
}
