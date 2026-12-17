import type { Money } from "@snapremote/money";

/** Chart of accounts codes used by payment postings (seeded in migration 0004). */
export const ACCOUNT = {
  processorBalance: "1005", // Processor balance - PayPal (asset)
  deferredRevenue: "2010", // Customer prepayments / deferred revenue (liability)
  productRevenue: "4000",
  deliveryRevenue: "4010",
  refundsAndCredits: "4200", // Refunds & credits (contra revenue)
  paymentFees: "6010", // Payment processing fees (expense)
} as const;

export interface PostingLine {
  account: string;
  debit?: bigint;
  credit?: bigint;
}
export interface Posting {
  /** Unique per business event; makes posting idempotent. */
  postingKey: string;
  sourceType: string;
  sourceId: string;
  memo: string;
  currency: string;
  lines: PostingLine[];
}

/** Card/PayPal capture: Dr 1005 processor balance / Cr 2010 deferred revenue. */
export function captureEntry(p: { paymentId: string; amount: Money }): Posting {
  return {
    postingKey: `payment:${p.paymentId}:capture`,
    sourceType: "payment",
    sourceId: p.paymentId,
    memo: "Payment captured",
    currency: p.amount.currency,
    lines: [
      { account: ACCOUNT.processorBalance, debit: p.amount.amountMinor },
      { account: ACCOUNT.deferredRevenue, credit: p.amount.amountMinor },
    ],
  };
}

/** Processor fee: Dr 6010 / Cr 1005. Null when there is no fee. */
export function feeEntry(p: { paymentId: string; fee: Money | null }): Posting | null {
  if (!p.fee || p.fee.amountMinor <= 0n) return null;
  return {
    postingKey: `payment:${p.paymentId}:fee`,
    sourceType: "payment",
    sourceId: p.paymentId,
    memo: "Processor fee",
    currency: p.fee.currency,
    lines: [
      { account: ACCOUNT.paymentFees, debit: p.fee.amountMinor },
      { account: ACCOUNT.processorBalance, credit: p.fee.amountMinor },
    ],
  };
}

/**
 * Refund paid out: Dr 2010 (before delivery, the prepayment is released) or Dr 4200 (after delivery, revenue
 * was already recognised, so the refund is contra revenue) / Cr 1005.
 */
export function refundEntry(p: { refundId: string; amount: Money; afterDelivery: boolean }): Posting {
  return {
    postingKey: `refund:${p.refundId}:payout`,
    sourceType: "refund",
    sourceId: p.refundId,
    memo: p.afterDelivery ? "Refund after delivery" : "Refund before delivery",
    currency: p.amount.currency,
    lines: [
      { account: p.afterDelivery ? ACCOUNT.refundsAndCredits : ACCOUNT.deferredRevenue, debit: p.amount.amountMinor },
      { account: ACCOUNT.processorBalance, credit: p.amount.amountMinor },
    ],
  };
}

/** Delivered: Dr 2010 (product + delivery) / Cr 4000 product, Cr 4010 delivery fee. */
export function recognitionEntry(p: { deliveryId: string; product: Money; delivery: Money }): Posting {
  const total = p.product.amountMinor + p.delivery.amountMinor;
  return {
    postingKey: `delivery:${p.deliveryId}:recognize`,
    sourceType: "delivery",
    sourceId: p.deliveryId,
    memo: "Revenue recognised on delivery",
    currency: p.product.currency,
    lines: [
      { account: ACCOUNT.deferredRevenue, debit: total },
      ...(p.product.amountMinor > 0n ? [{ account: ACCOUNT.productRevenue, credit: p.product.amountMinor }] : []),
      ...(p.delivery.amountMinor > 0n ? [{ account: ACCOUNT.deliveryRevenue, credit: p.delivery.amountMinor }] : []),
    ],
  };
}

/** True when debits equal credits and every line is positive on exactly one side. */
export function isBalanced(lines: PostingLine[]): boolean {
  let d = 0n;
  let c = 0n;
  for (const l of lines) {
    const dd = l.debit ?? 0n;
    const cc = l.credit ?? 0n;
    if (dd < 0n || cc < 0n || (dd > 0n) === (cc > 0n)) return false;
    d += dd;
    c += cc;
  }
  return lines.length >= 2 && d === c;
}
