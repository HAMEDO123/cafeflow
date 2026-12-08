import type { Portal } from "./portals";

/**
 * Browser fetch wrapper for /api/*. Throws ApiError with the server's stable error `code`.
 *   const order = await api<Order>("/api/orders/123");
 *   await api("/api/orders/123/pay", { method: "POST", body: { method: "cash" }, app: "pos" });
 */
export class ApiError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * The branch each portal's screen on this page shows. It goes along with every call: if someone
 * signed in at another branch in the same browser meanwhile, the server refuses the call instead of
 * doing it at that other branch, and the page reloads.
 */
const shownBranch = new Map<Portal, number>();
export function bindBranch(app: Portal, branchId: number | null): void {
  if (branchId === null) shownBranch.delete(app);
  else shownBranch.set(app, branchId);
}

export type ApiOptions = Omit<RequestInit, "body"> & {
  body?: unknown;
  /** Which staff session to use when the device has several (sets x-cafeflow-app). */
  app?: Portal;
};

export async function api<T = unknown>(url: string, opts: ApiOptions = {}): Promise<T> {
  const { body, app, headers, ...rest } = opts;
  const res = await fetch(url, {
    ...rest,
    method: rest.method ?? (body !== undefined ? "POST" : "GET"),
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(app ? { "x-cafeflow-app": app } : {}),
      ...(app && shownBranch.has(app) ? { "x-cafeflow-branch": String(shownBranch.get(app)) } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = data?.error ?? {};
    if (err.code === "branch_changed") window.location.reload();
    throw new ApiError(err.code ?? "http_error", res.status, err.message ?? res.statusText, err.details);
  }
  return data as T;
}
