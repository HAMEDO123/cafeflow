import "server-only";

/**
 * Runs a write once per client request id: when a slow or lost reply makes the app send it again,
 * the second call gets the first one's result instead of a second order or payment. Kept for ten
 * minutes in memory (one server process); a failed call is forgotten so it can be retried.
 */
const g = globalThis as unknown as { __cafeflowOnce?: Map<string, { at: number; result: Promise<unknown> }> };
const calls = (g.__cafeflowOnce ??= new Map());
const KEEP_MS = 10 * 60_000;

export function once<T>(scope: string, requestId: string | null | undefined, fn: () => Promise<T>): Promise<T> {
  if (!requestId) return fn();
  const key = `${scope}:${requestId}`;
  const seen = calls.get(key);
  if (seen) return seen.result as Promise<T>;
  for (const [k, v] of calls) {
    if (Date.now() - v.at < KEEP_MS) break; // oldest first
    calls.delete(k);
  }
  const result = fn();
  calls.set(key, { at: Date.now(), result });
  result.catch(() => calls.delete(key));
  return result;
}
