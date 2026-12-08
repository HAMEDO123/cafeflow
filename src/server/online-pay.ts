import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { branches, onlinePayments, orders, tables, type OnlinePayment } from "@/db/schema";
import { conflict, invalid, notFound } from "./errors";
import { amountDue } from "./order-math";
import { checkoutStatus, createCheckout, HYPERPAY_STEP, hyperPayConfig, notificationStatus, openNotification, widgetScriptUrl, type HyperPayConfig, type HyperPayStatus } from "./hyperpay";
import { getTableView, recordOnlinePayment } from "./orders";

/**
 * Guests paying the bill from the menu (Visa / Mastercard / Apple Pay) through a payment company.
 * The company is chosen with ONLINE_PAY_PROVIDER; until the café has an account, nothing is shown
 * to guests. "test" is a pretend company (a page that says paid or failed) for trying it out;
 * "hyperpay" is HyperPay (./hyperpay.ts), on its test system until HYPERPAY_MODE=live.
 *
 * `start` asks the company for a checkout and returns where to send the guest; the company's answer
 * (checked by asking it back, or its signed notification) ends in recordOnlinePayment.
 */
type Provider = {
  name: string;
  /** The smallest step the company charges in (fils): the total is rounded up to it, the extra goes to the tip. */
  step: number;
  start: (p: OnlinePayment) => Promise<{ url: string; ref?: string }>;
};

const testProvider: Provider = { name: "test", step: 1, start: async (p) => ({ url: `/pay/test/${p.id}` }) };

const hyperPayProvider = (cfg: HyperPayConfig): Provider => ({
  name: "hyperpay",
  step: HYPERPAY_STEP,
  start: async (p) => ({ url: `/pay/card/${p.id}`, ref: await createCheckout(cfg, p.amount + p.tip, p.id) }),
});

function provider(): Provider | null {
  const name = (process.env.ONLINE_PAY_PROVIDER ?? "").trim().toLowerCase();
  if (name === "test") return testProvider;
  if (name === "hyperpay") {
    const cfg = hyperPayConfig();
    return cfg ? hyperPayProvider(cfg) : null;
  }
  return null;
}

/** Whether guests can pay from the menu at all (a payment company is set up). */
export function onlinePayEnabled(): boolean {
  return provider() !== null;
}

/** The largest tip a guest can add: the bill itself, and never more than 100 JD. */
const maxTip = (due: number) => Math.min(due, 100_000);

/** A guest at a table starts paying the whole bill, with an optional tip. Returns where to send them. */
export async function startTablePayment(token: string, guest: string | null, tip: number): Promise<{ id: string; url: string }> {
  const p = provider();
  if (!p) throw conflict("online_pay_off", "Paying from the phone isn't set up yet");
  const view = await getTableView(token, guest);
  if (view.busy) throw conflict("table_busy", "Another phone holds this table");
  const order = view.order;
  if (!order) throw notFound("order");
  if (order.status === "pending" || order.rounds.some((r) => r.status === "pending")) throw conflict("round_pending", "Wait for the waiter to confirm your order");
  const due = amountDue(order);
  if (due <= 0) throw conflict("nothing_due", "Nothing left to pay");
  if (!Number.isInteger(tip) || tip < 0 || tip > maxTip(due)) throw invalid("invalid_tip", "That tip is not allowed");
  // A company that charges in whole 10 fils gets the total rounded up; those few fils are tip.
  tip = Math.ceil((due + tip) / p.step) * p.step - due;
  const [row] = await db
    .insert(onlinePayments)
    .values({ orderId: order.id, branchId: order.branchId, amount: due, tip, provider: p.name, returnPath: `/t/${token}` })
    .returning();
  let started: { url: string; ref?: string };
  try {
    started = await p.start(row!);
  } catch (e) {
    console.error("[online-pay] the payment company did not open a checkout", e);
    await db.update(onlinePayments).set({ status: "failed" }).where(eq(onlinePayments.id, row!.id));
    throw conflict("pay_unavailable", "Paying from the phone isn't working right now");
  }
  const { url, ref } = started;
  if (ref) await db.update(onlinePayments).set({ providerRef: ref }).where(eq(onlinePayments.id, row!.id));
  return { id: row!.id, url };
}

export type OnlinePayView = {
  id: string;
  status: OnlinePayment["status"];
  amount: number;
  tip: number;
  returnPath: string;
  orderNumber: number;
  tableLabel: string | null;
  branchAr: string;
  branchEn: string;
};

/** What the payment page and the guest's menu show about one payment (no staff details). */
export async function onlinePaymentView(id: string): Promise<OnlinePayView> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("online_payment");
  const [row] = await db
    .select({ p: onlinePayments, number: orders.number, table: tables.label, branchAr: branches.nameAr, branchEn: branches.nameEn })
    .from(onlinePayments)
    .innerJoin(orders, eq(orders.id, onlinePayments.orderId))
    .innerJoin(branches, eq(branches.id, onlinePayments.branchId))
    .leftJoin(tables, eq(tables.id, orders.tableId))
    .where(eq(onlinePayments.id, id));
  if (!row) throw notFound("online_payment");
  const { p } = row;
  return { id: p.id, status: p.status, amount: p.amount, tip: p.tip, returnPath: p.returnPath, orderNumber: row.number, tableLabel: row.table, branchAr: row.branchAr, branchEn: row.branchEn };
}

/** The pretend company's answer (test mode only): paid, or failed / cancelled by the guest. */
export async function finishTestPayment(id: string, ok: boolean): Promise<OnlinePayView> {
  if (provider()?.name !== "test") throw notFound("online_payment");
  const view = await onlinePaymentView(id);
  if (view.status === "pending") {
    if (ok) await recordOnlinePayment(id, `test-${Date.now()}`);
    else await db.update(onlinePayments).set({ status: "failed" }).where(and(eq(onlinePayments.id, id), eq(onlinePayments.status, "pending")));
  }
  return onlinePaymentView(id);
}

// --- HyperPay ---------------------------------------------------------------------------------------

/** What /pay/card/:id needs to show HyperPay's card form, or null when this isn't an open HyperPay payment. */
export async function cardCheckout(id: string): Promise<{ view: OnlinePayView; scriptUrl: string | null; brands: string; live: boolean } | null> {
  const cfg = provider()?.name === "hyperpay" ? hyperPayConfig() : null;
  if (!cfg || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db.select().from(onlinePayments).where(eq(onlinePayments.id, id));
  if (!row || row.provider !== "hyperpay") return null;
  const view = await onlinePaymentView(id);
  return { view, scriptUrl: row.status === "pending" && row.providerRef ? widgetScriptUrl(cfg, row.providerRef) : null, brands: cfg.brands, live: cfg.live };
}

/** Asking HyperPay again within this long answers from the last time (the menu polls while the guest waits). */
const RECHECK_MS = 4000;
const lastCheck = new Map<string, number>();

/**
 * Lands a HyperPay answer on the payment: paid (for exactly what we asked, in JOD, for this payment)
 * goes through recordOnlinePayment once; failed closes it; pending leaves it.
 */
async function settle(row: OnlinePayment, st: HyperPayStatus, via: string): Promise<void> {
  if (row.status !== "pending") return;
  if (st.outcome === "pending") return;
  if (st.outcome === "failed") {
    await db.update(onlinePayments).set({ status: "failed" }).where(and(eq(onlinePayments.id, row.id), eq(onlinePayments.status, "pending")));
    return;
  }
  const expected = row.amount + row.tip;
  if ((st.ref && st.ref !== row.id) || (st.currency && st.currency !== "JOD") || (st.fils !== null && st.fils !== expected)) {
    // Never happens with checkouts we opened; if it does, a person looks at it in HyperPay's dashboard.
    console.error(`[online-pay] HyperPay ${via} does not match payment ${row.id}`, { expected, got: st });
    return;
  }
  await recordOnlinePayment(row.id, st.paymentId ?? row.providerRef);
}

/** Asks HyperPay how an open payment went (after the guest comes back, and while the menu waits). */
export async function refreshOnlinePayment(id: string, force = false): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  const cfg = hyperPayConfig();
  if (!cfg) return;
  const [row] = await db.select().from(onlinePayments).where(eq(onlinePayments.id, id));
  if (!row || row.status !== "pending" || row.provider !== "hyperpay" || !row.providerRef) return;
  const now = Date.now();
  if (!force && now - (lastCheck.get(id) ?? 0) < RECHECK_MS) return;
  lastCheck.set(id, now);
  if (lastCheck.size > 500) for (const [k, t] of lastCheck) if (now - t > 60_000) lastCheck.delete(k);
  try {
    await settle(row, await checkoutStatus(cfg, row.providerRef), "status");
  } catch (e) {
    console.error(`[online-pay] could not ask HyperPay about ${id}`, e);
  }
}

/** HyperPay's payment notification (encrypted with HYPERPAY_WEBHOOK_KEY): lands the payment it is about. */
export async function hyperPayNotification(bodyHex: string, ivHex: string | null, tagHex: string | null): Promise<{ ok: true }> {
  const cfg = hyperPayConfig();
  if (!cfg?.webhookKey) throw notFound("webhook");
  if (!ivHex || !tagHex) throw invalid("bad_notification", "Missing IV or tag");
  let note: ReturnType<typeof openNotification>;
  try {
    note = openNotification(cfg.webhookKey, bodyHex, ivHex, tagHex);
  } catch {
    throw invalid("bad_notification", "Not a HyperPay notification");
  }
  if (note.type !== "PAYMENT") return { ok: true };
  const ref = note.payload?.merchantTransactionId;
  if (!ref || !/^[0-9a-f-]{36}$/i.test(ref)) return { ok: true };
  const [row] = await db.select().from(onlinePayments).where(eq(onlinePayments.id, ref));
  if (!row || row.provider !== "hyperpay") return { ok: true };
  await settle(row, notificationStatus(note.payload), "notification");
  return { ok: true };
}
