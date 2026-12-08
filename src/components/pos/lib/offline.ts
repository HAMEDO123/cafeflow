/**
 * Offline till, the device side. When the connection is gone, a counter sale (takeaway, paid in full
 * by cash or card, discounts allowed) is kept in this browser's storage with a receipt number like
 * "A-17", and so is a refund; both upload (/api/pos/offline/sync, /api/pos/offline/refund) as soon as
 * the server answers again, oldest first (offline-sync.tsx). Server side: src/server/pos-offline.ts.
 *
 * A manager PIN typed offline can't be checked here: it is sealed with the server's public key
 * (sealPin) so nobody on the till can read it back, and the server checks it on upload.
 *
 * Everything lives in localStorage: writes are synchronous (nothing half-saved if the tab closes),
 * and every tab of the till sees the same queue.
 */
import { api, ApiError } from "@/lib/api";
import { newRequestId } from "@/lib/request-id";
import { businessDateClient } from "./format";
import { hasDiscountRules, type Ticket } from "./ticket";
import type { MenuProduct, PosOrderDetail, WireItem } from "./types";

export type OfflinePass = { token: string; shiftId: number; expiresAt: string; /** The server's public key for sealing PINs (SPKI, base64). */ pinKey: string };

/** A manager's approval carried by an offline sale or refund: a token the server gave while online, or a PIN sealed offline. */
export type OfflineApproval = { token?: string; pin?: string } | null;

export type OfflineLine = {
  productId: number;
  sizeId: number | null;
  optionIds: number[];
  qty: number;
  note: string | null;
  unitPrice: number;
  nameAr: string;
  nameEn: string;
  size: { id: number; nameAr: string; nameEn: string; price: number } | null;
  options: { id: number; groupId: number; groupNameAr: string; groupNameEn: string; nameAr: string; nameEn: string; price: number }[];
};

export type OfflineSale = {
  clientId: string;
  localNumber: string;
  soldAt: string;
  note: string | null;
  lines: OfflineLine[];
  /** Line discounts point at `lines` by position. */
  discounts?: { lines: { index: number; kind: "amount" | "percent"; value: number }[]; order: { kind: "amount" | "percent"; value: number } | null };
  approval?: OfflineApproval;
  payment: { method: "cash" | "card"; tendered?: number };
  pass: string;
  branchId: number;
  staffId: number;
  staffName: string;
  total: number;
  /** "failed": the server refused it (not a connection problem); kept for the manager, not retried. */
  state: "waiting" | "failed";
  error?: string;
  tries: number;
};

/** A refund given offline. Items of a sale still on the device go by position (they have no server ids yet). */
export type OfflineRefund = {
  kind: "refund";
  clientId: string;
  orderId: string;
  itemIds?: number[];
  lineIndexes?: number[];
  amount?: number;
  /** What it gave back (for the screens; the server works it out again). */
  total: number;
  reason: string | null;
  at: string;
  approval: OfflineApproval;
  pass: string;
  branchId: number;
  staffId: number;
  staffName: string;
  state: "waiting" | "failed";
  error?: string;
  tries: number;
};

/** What the till keeps for upload, oldest first. Sales have no `kind` (the first version had none). */
export type OfflineOp = (OfflineSale & { kind?: "sale" }) | OfflineRefund;
export const isRefund = (op: OfflineOp): op is OfflineRefund => op.kind === "refund";
export const isSale = (op: OfflineOp): op is OfflineSale & { kind?: "sale" } => op.kind !== "refund";

export type OfflineMethod = OfflineSale["payment"]["method"];

/** Why a sale can't be kept on the device. */
export type OfflineWhy = "notNew" | "table" | "drive" | "app" | "empty" | "noPass" | "noStorage";

/** Keeps a paid sale on the device (PosApp); `committed` = the order this payment had just made on the server. */
export type OfflineSell = (payment: OfflineSale["payment"], committed?: PosOrderDetail) => { detail: PosOrderDetail } | { why: OfflineWhy };

/** Aborts a request after `ms` (AbortSignal.timeout is missing on older tablets). */
export function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms);
  const c = new AbortController();
  setTimeout(() => c.abort(new DOMException("Timed out", "TimeoutError")), ms);
  return c.signal;
}

const QUEUE_KEY = "cafeflow-pos-offline-queue:v1";
const NUMBER_KEY = "cafeflow-pos-offline-number:v1";
const LETTER_KEY = "cafeflow-pos-device-letter:v1";
const passKey = (branchId: number, staffId: number) => `cafeflow-pos-offline-pass:v1:${branchId}:${staffId}`;
const PIN_KEY = "cafeflow-pos-offline-pinkey:v1";
const CHANGED = "cafeflow-offline-queue";

// ------------------------------------------------------------------ storage

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** True when the browser kept it (storage can be full or blocked). */
function write(key: string, value: unknown): boolean {
  try {
    const raw = JSON.stringify(value);
    localStorage.setItem(key, raw);
    return localStorage.getItem(key) === raw;
  } catch {
    return false;
  }
}

/** A copy of what a screen last loaded, for when the connection is gone. */
export function readCache<T>(key: string): T | null {
  return read<T>(key);
}

/** Keeps a copy (best effort: a full storage just means no copy). Old copies of other days are dropped. */
export function writeCache(key: string, value: unknown): void {
  if (write(key, value)) return;
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith("cafeflow-pos-order")) localStorage.removeItem(k);
  } catch {
    /* ignore */
  }
  write(key, value);
}

export function storageWorks(): boolean {
  return write("cafeflow-pos-storage-check", 1);
}

// ------------------------------------------------------------------ pass

export function savePass(branchId: number, staffId: number, pass: OfflinePass | null): void {
  if (pass) {
    write(passKey(branchId, staffId), pass);
    write(PIN_KEY, pass.pinKey);
  }
  else {
    try {
      localStorage.removeItem(passKey(branchId, staffId));
    } catch {
      /* ignore */
    }
  }
}

/** This cashier's stored pass, whatever shift it is for, if it is still good (screens that don't know the shift). */
export function loadAnyPass(branchId: number, staffId: number): OfflinePass | null {
  const pass = read<OfflinePass>(passKey(branchId, staffId));
  return pass && new Date(pass.expiresAt).getTime() > Date.now() ? pass : null;
}

/**
 * Seals a manager PIN typed offline for one action: only the server can open it (RSA-OAEP with its
 * public key), and the one-time id stops the same sealed PIN from approving a second thing.
 * Null when this browser can't (no https, or the till never got the key while online).
 */
export async function sealPin(pin: string, action: "discount" | "refund" | "void"): Promise<string | null> {
  const spki = read<string>(PIN_KEY);
  if (!spki || !globalThis.crypto?.subtle) return null;
  try {
    const der = Uint8Array.from(atob(spki), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey("spki", der, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
    const plain = new TextEncoder().encode(JSON.stringify({ pin, nonce: newRequestId(), action }));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "RSA-OAEP" }, key, plain));
    return btoa(String.fromCharCode(...sealed));
  } catch {
    return null;
  }
}

/** The approval a ticket carries, as an offline upload sends it ("offline:<sealed>" = PIN typed offline). */
export function ticketApproval(token: string | null): OfflineApproval {
  if (!token) return null;
  return token.startsWith("offline:") ? { pin: token.slice(8) } : { token };
}

/** The stored pass for this cashier's shift, if it is still good. */
export function loadPass(branchId: number, staffId: number, shiftId: number): OfflinePass | null {
  const pass = read<OfflinePass>(passKey(branchId, staffId));
  if (!pass || pass.shiftId !== shiftId || new Date(pass.expiresAt).getTime() < Date.now()) return null;
  return pass;
}

// ------------------------------------------------------------------ queue

let cachedRaw: string | null | undefined;
let cached: OfflineOp[] = [];
const EMPTY: OfflineOp[] = [];

/** The queue (same array while unchanged, for useSyncExternalStore). */
export function readQueue(): OfflineOp[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(QUEUE_KEY);
  } catch {
    return EMPTY;
  }
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  try {
    const list = raw ? (JSON.parse(raw) as OfflineOp[]) : [];
    cached = Array.isArray(list) ? list : [];
  } catch {
    cached = [];
  }
  return cached;
}

export const serverQueue = (): OfflineOp[] => EMPTY;

function writeQueue(list: OfflineOp[]): boolean {
  const ok = write(QUEUE_KEY, list);
  if (ok) window.dispatchEvent(new Event(CHANGED));
  return ok;
}

export function subscribeQueue(fn: () => void): () => void {
  const onStorage = (e: StorageEvent) => (e.key === null || e.key === QUEUE_KEY) && fn();
  window.addEventListener("storage", onStorage);
  window.addEventListener(CHANGED, fn);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CHANGED, fn);
  };
}

/** Keeps a sale or refund on the device. False when the browser couldn't store it: the cashier must be told. */
export function addSale(op: OfflineOp): boolean {
  return writeQueue([...readQueue().filter((s) => s.clientId !== op.clientId), op]);
}

export function removeSale(clientId: string): void {
  writeQueue(readQueue().filter((s) => s.clientId !== clientId));
}

function updateSale(clientId: string, patch: Pick<OfflineSale, "tries"> & Partial<Pick<OfflineSale, "state" | "error">>): void {
  writeQueue(readQueue().map((s) => (s.clientId === clientId ? ({ ...s, ...patch } as OfflineOp) : s)));
}

// ------------------------------------------------------------------ receipt number

const LETTERS = "ABCDEFGHJKLMNPRSTUVWXYZ";

/** "A-17": this device's letter (picked once) and its offline count for the business day. */
export function nextLocalNumber(now: Date): string {
  let letter = read<string>(LETTER_KEY);
  if (!letter || !LETTERS.includes(letter)) {
    letter = LETTERS[crypto.getRandomValues(new Uint8Array(1))[0] % LETTERS.length];
    write(LETTER_KEY, letter);
  }
  const day = businessDateClient(now);
  const last = read<{ day: string; n: number }>(NUMBER_KEY);
  const n = last && last.day === day ? last.n + 1 : 1;
  write(NUMBER_KEY, { day, n });
  return `${letter}-${n}`;
}

// ------------------------------------------------------------------ connection

/**
 * The request never got a real answer: no network, the server or tunnel down (a proxy error page),
 * or it took too long. Errors the server itself sent (wrong PIN, price changed...) are not.
 */
export function isConnectionError(e: unknown): boolean {
  if (e instanceof ApiError) return e.status === 0 || e.status === 408 || e.status === 502 || e.status === 503 || e.status === 504 || (e.status >= 520 && e.status <= 530);
  if (e instanceof TypeError || e instanceof SyntaxError) return true; // fetch failed / an HTML error page
  return e instanceof DOMException && (e.name === "AbortError" || e.name === "TimeoutError");
}

// ------------------------------------------------------------------ the sale

/** Why this ticket can't be sold offline (null when it can). */
export function offlineBlocker(t: Ticket): Exclude<OfflineWhy, "noPass" | "noStorage"> | null {
  if (t.orderId) return "notNew";
  if (t.lines.length === 0) return "empty";
  if (t.type === "drive_thru") return "drive";
  if (t.type === "delivery") return "app";
  if (t.tableId !== null) return "table";
  if (t.lines.some((l) => l.productId === null)) return "notNew";
  return null;
}

/** The ticket's discounts as an offline sale sends them (line discounts by position). */
export function offlineDiscounts(t: Ticket): OfflineSale["discounts"] {
  if (!hasDiscountRules(t)) return undefined;
  return { lines: t.lines.flatMap((l, index) => (l.discount ? [{ index, kind: l.discount.kind, value: l.discount.value }] : [])), order: t.orderDiscount };
}

/** The sale's lines with what each item and choice was called and cost, as the receipt shows them. */
export function offlineLines(t: Ticket, products: Map<number, MenuProduct>): OfflineLine[] {
  return t.lines.map((l) => {
    const p = products.get(l.productId!);
    const size = p?.sizes.find((s) => s.id === l.sizeId) ?? null;
    const options: OfflineLine["options"] = [];
    for (const g of p?.optionGroups ?? []) {
      for (const o of g.options) {
        if (l.optionIds.includes(o.id)) options.push({ id: o.id, groupId: g.id, groupNameAr: g.nameAr, groupNameEn: g.nameEn, nameAr: o.nameAr, nameEn: o.nameEn, price: o.price });
      }
    }
    return {
      productId: l.productId!,
      sizeId: l.sizeId,
      optionIds: l.optionIds,
      qty: l.qty,
      note: l.note.trim() || null,
      unitPrice: l.unitPrice,
      nameAr: l.nameAr,
      nameEn: l.nameEn,
      size: size && { id: size.id, nameAr: size.nameAr, nameEn: size.nameEn, price: size.price },
      options,
    };
  });
}

/** A stand-in order for the receipt and the paid screen of a sale kept on the device. */
export function localDetail(sale: OfflineSale, branchId: number, taxRate: number): PosOrderDetail {
  const items: WireItem[] = sale.lines.map((l, i) => ({
    id: -(i + 1),
    orderId: sale.clientId,
    productId: l.productId,
    nameAr: l.nameAr,
    nameEn: l.nameEn,
    size: l.size,
    options: l.options,
    qty: l.qty,
    unitPrice: l.unitPrice,
    total: l.unitPrice * l.qty,
    note: l.note,
    status: "accepted",
    addedRound: 1,
    paid: true,
    voidReason: null,
    createdAt: sale.soldAt,
  }));
  const tendered = sale.payment.method === "cash" ? Math.max(sale.total, sale.payment.tendered ?? sale.total) : sale.total;
  return {
    id: sale.clientId,
    branchId,
    number: 0,
    businessDate: businessDateClient(new Date(sale.soldAt)),
    source: "pos",
    type: "takeaway",
    tableId: null,
    tableLabel: null,
    driveNumber: null,
    carInfo: null,
    guestName: null,
    note: sale.note,
    status: "closed",
    subtotal: items.reduce((sum, i) => sum + i.total, 0),
    discount: items.reduce((sum, i) => sum + i.total, 0) - sale.total,
    total: sale.total,
    tax: Math.round((sale.total * taxRate) / (100 + taxRate)),
    paidTotal: sale.total,
    refundedTotal: 0,
    paymentStatus: "paid",
    createdBy: sale.staffId,
    createdAt: sale.soldAt,
    updatedAt: sale.soldAt,
    closedAt: sale.soldAt,
    offline: { number: sale.localNumber, soldAt: sale.soldAt, syncedAt: "" },
    items,
    payments: [{ id: -1, orderId: sale.clientId, shiftId: null, staffId: sale.staffId, method: sale.payment.method, amount: sale.total, tendered, change: tendered - sale.total, itemIds: null, createdAt: sale.soldAt }],
    refunds: [],
    discountBreakdown: null,
  };
}

/** The number to show for an order: a sale still on the device shows its offline number. */
export const orderNumberText = (o: Pick<PosOrderDetail, "number" | "offline">): string => (o.offline && !o.offline.syncedAt ? o.offline.number : String(o.number));

export { newRequestId };

// ------------------------------------------------------------------ upload

let flushing: Promise<void> | null = null;

/**
 * Uploads every waiting sale, oldest first. Stops at the first connection problem (try again later);
 * a sale the server refuses is marked failed and kept. One run at a time per page.
 */
export function flushQueue(): Promise<void> {
  flushing ??= (async () => {
    try {
      for (const sale of readQueue()) {
        if (sale.state !== "waiting") continue;
        const { clientId } = sale;
        try {
          if (isRefund(sale)) {
            const { pass, orderId, itemIds, lineIndexes, amount, reason, at, approval } = sale;
            await api("/api/pos/offline/refund", { body: { pass, clientId, orderId, itemIds, lineIndexes, amount, reason, at, approval }, signal: timeoutSignal(20_000) });
          } else {
            const { pass, localNumber, soldAt, note, lines, discounts, approval, payment } = sale;
            await api("/api/pos/offline/sync", { body: { pass, clientId, localNumber, soldAt, note, lines, discounts, approval, payment }, signal: timeoutSignal(20_000) });
          }
          removeSale(clientId);
        } catch (e) {
          if (isConnectionError(e)) {
            updateSale(clientId, { tries: sale.tries + 1 });
            return;
          }
          updateSale(clientId, { state: "failed", error: e instanceof ApiError ? e.code : "error", tries: sale.tries + 1 });
        }
      }
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

/** Puts the sales the server refused back in line and tries again (the manager fixed what was wrong, or it was a one-off). */
export function retryFailed(): Promise<void> {
  if (readQueue().some((s) => s.state === "failed")) writeQueue(readQueue().map((s) => (s.state === "failed" ? { ...s, state: "waiting" as const, error: undefined } : s)));
  return flushQueue();
}
