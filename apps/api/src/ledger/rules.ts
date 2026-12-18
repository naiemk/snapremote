import type { Money } from "@snapremote/money";

/** Chart of accounts codes used by payment postings (seeded in migration 0004). */
export const ACCOUNT = {
  processorBalance: "1005", // Processor balance - PayPal (asset)
  cryptoClearing: "1007", // Crypto clearing - stablecoin invoices (asset)
  customerWallet: "2000", // Customer wallet balances (liability)
  deferredRevenue: "2010", // Customer prepayments / deferred revenue (liability)
  productRevenue: "4000",
  deliveryRevenue: "4010",
  refundsAndCredits: "4200", // Refunds & credits (contra revenue)
  paymentFees: "6010", // Payment processing fees (expense)
  disputeFundsWithdrawn: "1400", // Dispute funds withdrawn by the processor (asset, held until resolved)
  chargebackLoss: "6015", // Chargebacks lost + dispute fees (expense)
  fulfillerFloat: "1300", // Fulfiller floats: cash held by ops to buy from vendors (asset)
  cogsProducts: "5000", // COGS - vendor purchases (expense)
  cogsDeliveryFee: "5010", // COGS - vendor delivery fees (expense)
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
export function captureEntry(p: { paymentId: string; amount: Money; rail?: string }): Posting {
  // Paid from the wallet: the stored-value liability (2000) converts into deferred revenue (2010); no processor involved.
  const from = p.rail === "wallet" ? ACCOUNT.customerWallet : p.rail === "crypto" ? ACCOUNT.cryptoClearing : ACCOUNT.processorBalance;
  return {
    postingKey: `payment:${p.paymentId}:capture`,
    sourceType: "payment",
    sourceId: p.paymentId,
    memo: "Payment captured",
    currency: p.amount.currency,
    lines: [
      { account: from, debit: p.amount.amountMinor },
      { account: ACCOUNT.deferredRevenue, credit: p.amount.amountMinor },
    ],
  };
}

/** Wallet top-up captured: Dr 1005 processor balance / Cr 2000 customer wallet balances. */
export function topupEntry(p: { topupId: string; amount: Money; rail?: string }): Posting {
  return {
    postingKey: `topup:${p.topupId}:capture`,
    sourceType: "wallet_topup",
    sourceId: p.topupId,
    memo: "Wallet top-up captured",
    currency: p.amount.currency,
    lines: [
      { account: p.rail === "crypto" ? ACCOUNT.cryptoClearing : ACCOUNT.processorBalance, debit: p.amount.amountMinor },
      { account: ACCOUNT.customerWallet, credit: p.amount.amountMinor },
    ],
  };
}

/** Stablecoin received that does not settle an order (under, over, late): Dr 1007 crypto clearing / Cr 2000 customer wallet. */
export function cryptoWalletCreditEntry(p: { invoiceId: string; seq: number; amount: Money; reason: string }): Posting {
  return {
    postingKey: `crypto:${p.invoiceId}:wallet:${p.seq}`,
    sourceType: "crypto_invoice",
    sourceId: p.invoiceId,
    memo: `Crypto received credited to wallet (${p.reason})`,
    currency: p.amount.currency,
    lines: [
      { account: ACCOUNT.cryptoClearing, debit: p.amount.amountMinor },
      { account: ACCOUNT.customerWallet, credit: p.amount.amountMinor },
    ],
  };
}

/** Processor fee on a top-up: Dr 6010 / Cr 1005. */
export function topupFeeEntry(p: { topupId: string; fee: Money | null }): Posting | null {
  if (!p.fee || p.fee.amountMinor <= 0n) return null;
  return {
    postingKey: `topup:${p.topupId}:fee`,
    sourceType: "wallet_topup",
    sourceId: p.topupId,
    memo: "Processor fee on wallet top-up",
    currency: p.fee.currency,
    lines: [
      { account: ACCOUNT.paymentFees, debit: p.fee.amountMinor },
      { account: ACCOUNT.processorBalance, credit: p.fee.amountMinor },
    ],
  };
}

/** Care or promotional credit issued to a wallet: Dr 4200 refunds & credits / Cr 2000. */
export function walletCreditEntry(p: { walletTxId: string; amount: Money; promo: boolean }): Posting {
  return {
    postingKey: `wallet_tx:${p.walletTxId}:credit`,
    sourceType: "wallet_transaction",
    sourceId: p.walletTxId,
    memo: p.promo ? "Promotional wallet credit" : "Wallet credit",
    currency: p.amount.currency,
    lines: [
      { account: ACCOUNT.refundsAndCredits, debit: p.amount.amountMinor },
      { account: ACCOUNT.customerWallet, credit: p.amount.amountMinor },
    ],
  };
}

/** A wallet credit taken back (e.g. a voided referral reward): Dr 2000 / Cr 4200, the mirror of walletCreditEntry. */
export function walletCreditReversalEntry(p: { walletTxId: string; amount: Money }): Posting {
  return {
    postingKey: `wallet_tx:${p.walletTxId}:reversal`,
    sourceType: "wallet_transaction",
    sourceId: p.walletTxId,
    memo: "Wallet credit reversed",
    currency: p.amount.currency,
    lines: [
      { account: ACCOUNT.customerWallet, debit: p.amount.amountMinor },
      { account: ACCOUNT.refundsAndCredits, credit: p.amount.amountMinor },
    ],
  };
}

/** Unspent promotional credit expired: Dr 2000 / Cr 4200 (the credit is reversed). */
export function walletExpiryEntry(p: { lotId: string; amount: Money }): Posting {
  return {
    postingKey: `promo_lot:${p.lotId}:expire`,
    sourceType: "wallet_promo_lot",
    sourceId: p.lotId,
    memo: "Promotional wallet credit expired",
    currency: p.amount.currency,
    lines: [
      { account: ACCOUNT.customerWallet, debit: p.amount.amountMinor },
      { account: ACCOUNT.refundsAndCredits, credit: p.amount.amountMinor },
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
export function refundEntry(p: { refundId: string; amount: Money; afterDelivery: boolean; rail?: string }): Posting {
  // A wallet-paid portion goes back to the wallet (Cr 2000) instead of out through the processor (Cr 1005).
  // Crypto payments are refunded to the wallet only (no on-chain refunds).
  const to = p.rail === "wallet" || p.rail === "crypto" ? ACCOUNT.customerWallet : ACCOUNT.processorBalance;
  return {
    postingKey: `refund:${p.refundId}:payout`,
    sourceType: "refund",
    sourceId: p.refundId,
    memo: p.afterDelivery ? "Refund after delivery" : "Refund before delivery",
    currency: p.amount.currency,
    lines: [
      { account: p.afterDelivery ? ACCOUNT.refundsAndCredits : ACCOUNT.deferredRevenue, debit: p.amount.amountMinor },
      { account: to, credit: p.amount.amountMinor },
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
/** Dispute opened: the processor withdraws the funds. Dr 1400 / Cr 1005. */
export function disputeHoldEntry(p: { disputeId: string; amount: Money }): Posting {
  return {
    postingKey: `dispute:${p.disputeId}:hold`,
    sourceType: "dispute",
    sourceId: p.disputeId,
    memo: "Dispute opened: funds withdrawn",
    currency: p.amount.currency,
    lines: [
      { account: ACCOUNT.disputeFundsWithdrawn, debit: p.amount.amountMinor },
      { account: ACCOUNT.processorBalance, credit: p.amount.amountMinor },
    ],
  };
}

/** Dispute won: the funds come back. Dr 1005 / Cr 1400. */
export function disputeReleaseEntry(p: { disputeId: string; amount: Money }): Posting {
  return {
    postingKey: `dispute:${p.disputeId}:release`,
    sourceType: "dispute",
    sourceId: p.disputeId,
    memo: "Dispute won: funds returned",
    currency: p.amount.currency,
    lines: [
      { account: ACCOUNT.processorBalance, debit: p.amount.amountMinor },
      { account: ACCOUNT.disputeFundsWithdrawn, credit: p.amount.amountMinor },
    ],
  };
}

/** Dispute lost or accepted: the held funds become an expense. Dr 6015 / Cr 1400. */
export function disputeLossEntry(p: { disputeId: string; amount: Money }): Posting {
  return {
    postingKey: `dispute:${p.disputeId}:loss`,
    sourceType: "dispute",
    sourceId: p.disputeId,
    memo: "Dispute lost: chargeback written off",
    currency: p.amount.currency,
    lines: [
      { account: ACCOUNT.chargebackLoss, debit: p.amount.amountMinor },
      { account: ACCOUNT.disputeFundsWithdrawn, credit: p.amount.amountMinor },
    ],
  };
}

/** Dispute fee charged by the processor. Dr 6015 / Cr 1005. */
export function disputeFeeEntry(p: { disputeId: string; fee: Money | null }): Posting | null {
  if (!p.fee || p.fee.amountMinor <= 0n) return null;
  return {
    postingKey: `dispute:${p.disputeId}:fee`,
    sourceType: "dispute",
    sourceId: p.disputeId,
    memo: "Dispute fee",
    currency: p.fee.currency,
    lines: [
      { account: ACCOUNT.chargebackLoss, debit: p.fee.amountMinor },
      { account: ACCOUNT.processorBalance, credit: p.fee.amountMinor },
    ],
  };
}

/**
 * Fulfilment reconciled from a vendor receipt (docs/07): Dr 5000 COGS products, Dr 5010 vendor delivery fee / Cr 1300 fulfiller float,
 * in the order currency (the receipt's IRR cost already converted at the rate captured with it).
 */
export function receiptCogsEntry(p: { receiptId: string; products: Money; fee: Money }): Posting | null {
  const total = p.products.amountMinor + p.fee.amountMinor;
  if (total <= 0n) return null; // a zero-value receipt has nothing to post
  return {
    postingKey: `receipt:${p.receiptId}:cogs`,
    sourceType: "receipt",
    sourceId: p.receiptId,
    memo: "Fulfilment reconciled: COGS from vendor receipt",
    currency: p.products.currency,
    lines: [
      { account: ACCOUNT.cogsProducts, debit: p.products.amountMinor },
      ...(p.fee.amountMinor > 0n ? [{ account: ACCOUNT.cogsDeliveryFee, debit: p.fee.amountMinor }] : []),
      { account: ACCOUNT.fulfillerFloat, credit: total },
    ].filter((l) => (l.debit ?? l.credit ?? 0n) > 0n),
  };
}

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
