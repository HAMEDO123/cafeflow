/**
 * Pure POS math (no DB, no "server-only"): used by the cashier UI to preview totals and by
 * pos-orders.ts to compute the real discount. Unit-tested in tests/pos-math.test.ts.
 *
 * Discounts (all integer fils, tax included):
 *   line discount   = amount: min(value, line total) | percent: round(line total * value / 100)
 *   order discount  = the same rule applied to (subtotal - line discounts)
 *   order.discount  = sum(line discounts) + order discount       (stored via setDiscount)
 */
import type { DiscountRule } from "@/db/schema/pos";

export type { DiscountKind, DiscountRule } from "@/db/schema/pos";

export const MAX_PERCENT = 100;

export function isValidRule(rule: DiscountRule | null | undefined): rule is DiscountRule {
  if (!rule) return false;
  if (!Number.isFinite(rule.value) || rule.value <= 0) return false;
  if (rule.kind === "percent") return rule.value <= MAX_PERCENT;
  return rule.kind === "amount" && Number.isInteger(rule.value);
}

/** Fils taken off `base` by `rule` (never more than base, never negative). */
export function discountAmount(base: number, rule: DiscountRule | null | undefined): number {
  if (!isValidRule(rule) || base <= 0) return 0;
  const raw = rule.kind === "percent" ? Math.round((base * rule.value) / 100) : rule.value;
  return Math.max(0, Math.min(base, raw));
}

export type DiscountLine<K> = { key: K; total: number };

export type DiscountBreakdown<K> = {
  subtotal: number;
  lines: { key: K; amount: number }[];
  lineTotal: number;
  orderAmount: number;
  /** lineTotal + orderAmount */
  total: number;
  /** subtotal - total */
  due: number;
};

export function computeDiscounts<K>(lines: DiscountLine<K>[], lineRules: Map<K, DiscountRule>, orderRule: DiscountRule | null | undefined): DiscountBreakdown<K> {
  const subtotal = lines.reduce((s, l) => s + l.total, 0);
  const perLine = lines.map((l) => ({ key: l.key, amount: discountAmount(l.total, lineRules.get(l.key)) })).filter((l) => l.amount > 0);
  const lineTotal = perLine.reduce((s, l) => s + l.amount, 0);
  const orderAmount = discountAmount(subtotal - lineTotal, orderRule);
  const total = lineTotal + orderAmount;
  return { subtotal, lines: perLine, lineTotal, orderAmount, total, due: subtotal - total };
}

/**
 * What each line is worth after its own discount and its share of the order discount. The shares
 * add up exactly to the order discount.
 */
export function netLineValues<K>(lines: DiscountLine<K>[], lineAmounts: Map<K, number>, orderAmount: number): Map<K, number> {
  const bases = lines.map((l) => ({ key: l.key, base: Math.max(0, l.total - (lineAmounts.get(l.key) ?? 0)) }));
  const sum = bases.reduce((s, b) => s + b.base, 0);
  const out = new Map<K, number>();
  let seen = 0;
  let given = 0;
  for (const b of bases) {
    seen += b.base;
    const upTo = sum > 0 ? Math.round((orderAmount * seen) / sum) : 0;
    out.set(b.key, b.base - (upTo - given));
    given = upTo;
  }
  return out;
}

/** Same rules (ignoring computed amounts)? Used to skip re-approval when nothing changed. */
export function sameRules(
  a: { lines: { itemId: number; kind: string; value: number }[]; order: DiscountRule | null },
  b: { lines: { itemId: number; kind: string; value: number }[]; order: DiscountRule | null },
): boolean {
  const key = (l: { itemId: number; kind: string; value: number }) => `${l.itemId}:${l.kind}:${l.value}`;
  const sa = a.lines.map(key).sort().join("|");
  const sb = b.lines.map(key).sort().join("|");
  const oa = a.order ? `${a.order.kind}:${a.order.value}` : "";
  const ob = b.order ? `${b.order.kind}:${b.order.value}` : "";
  return sa === sb && oa === ob;
}

/** Quick cash buttons: exact, next round JOD, then common notes above the amount. */
export function quickCashAmounts(due: number): number[] {
  if (due <= 0) return [];
  const out = [due];
  const nextJod = Math.ceil(due / 1000) * 1000;
  if (nextJod !== due) out.push(nextJod);
  for (const note of [5000, 10000, 20000, 50000]) {
    if (note > due && !out.includes(note)) out.push(note);
    if (out.length >= 4) break;
  }
  return out.slice(0, 4);
}

/** Splits `total` into `parts` near-equal amounts (the first ones absorb the remainder). */
export function splitEven(total: number, parts: number): number[] {
  const n = Math.max(1, Math.floor(parts));
  const base = Math.floor(total / n / 10) * 10; // keep 10-fils steps where possible
  const out = Array.from({ length: n }, () => base);
  let rest = total - base * n;
  for (let i = 0; rest > 0; i = (i + 1) % n) {
    const step = Math.min(rest, rest >= 10 ? 10 : rest);
    out[i] += step;
    rest -= step;
  }
  return out;
}
