import { z } from "zod";
import { currencySchema } from "./commerce.js";
import { defineRoute } from "./index.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
const positiveMinor = z.number().int().positive();
/** Sent as the Idempotency-Key header over REST. Required. */
const idempotencyKey = z.string().min(8).max(128);

export const WALLET_TX_KINDS = ["topup", "spend", "refund", "credit", "promo_credit", "promo_expiry"] as const;
export const walletTxKindSchema = z.enum(WALLET_TX_KINDS);

export const walletSchema = z.object({
  id: uuid,
  currency: currencySchema,
  /** Everything the buyer can spend. */
  balanceMinor: z.number().int().nonnegative(),
  /** The part of the balance that is promotional credit and will expire. */
  promoMinor: z.number().int().nonnegative(),
  nextExpiry: z.object({ amountMinor: z.number().int().positive(), expiresAt: iso }).nullable(),
});
export type WalletDto = z.infer<typeof walletSchema>;

export const walletTransactionSchema = z.object({
  id: uuid,
  currency: currencySchema,
  kind: walletTxKindSchema,
  /** Signed: negative when money left the wallet. */
  amountMinor: z.number().int(),
  promoPartMinor: z.number().int(),
  balanceAfterMinor: z.number().int().nonnegative(),
  orderId: uuid.nullable(),
  reason: z.string().nullable(),
  createdAt: iso,
});
export type WalletTransactionDto = z.infer<typeof walletTransactionSchema>;

export const topupSchema = z.object({
  id: uuid,
  rail: z.enum(["fake", "paypal", "crypto", "wallet"]),
  state: z.enum(["created", "credited", "failed"]),
  amountMinor: positiveMinor,
  currency: currencySchema,
  createdAt: iso,
});

export const getWalletRoute = defineRoute({
  name: "get_wallet",
  method: "GET",
  path: "/v1/wallet",
  input: z.object({}),
  output: z.object({ wallets: z.array(walletSchema) }),
  scope: "self",
});

export const listWalletTransactionsRoute = defineRoute({
  name: "list_wallet_transactions",
  method: "GET",
  path: "/v1/wallet/transactions",
  input: z.object({ currency: currencySchema.optional(), limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) }),
  output: z.object({ transactions: z.array(walletTransactionSchema) }),
  scope: "self",
});

/** Starts a top-up. The wallet is credited only when the payment captures, never by this call. */
export const startWalletTopupRoute = defineRoute({
  name: "start_wallet_topup",
  method: "POST",
  path: "/v1/wallet/topups",
  input: z.object({ amountMinor: positiveMinor, currency: currencySchema, rail: z.enum(["fake", "paypal", "crypto"]).optional(), idempotencyKey }),
  output: z.object({ topup: topupSchema, approvalUrl: z.string().nullable() }),
  scope: "self",
});

/** After the buyer approved the top-up at the provider: captures it and credits the wallet (also done by the webhook). */
export const captureWalletTopupRoute = defineRoute({
  name: "capture_wallet_topup",
  method: "POST",
  path: "/v1/wallet/topups/:id/capture",
  input: z.object({ id: uuid }),
  output: z.object({ topup: topupSchema, pending: z.boolean() }),
  scope: "self",
});

/** Pays the buyer's own order from the wallet, fully or partly. The rest is paid through another rail. */
export const payOrderWithWalletRoute = defineRoute({
  name: "pay_order_with_wallet",
  method: "POST",
  path: "/v1/orders/:id/pay-with-wallet",
  input: z.object({ id: uuid, amountMinor: positiveMinor.optional(), idempotencyKey }),
  output: z.object({
    orderId: uuid,
    orderState: z.string(),
    paidMinor: z.number().int().positive(),
    remainingMinor: z.number().int().nonnegative(),
    walletBalanceMinor: z.number().int().nonnegative(),
    replayed: z.boolean(),
  }),
  scope: "self",
});

/** Human staff only (care:refund). Support credit counts toward the per-order cap together with refunds; promotional credit is admin-only and expires. */
export const issueWalletCreditRoute = defineRoute({
  name: "issue_wallet_credit",
  method: "POST",
  path: "/v1/ops/wallet/credits",
  input: z.object({
    userId: uuid,
    currency: currencySchema,
    amountMinor: positiveMinor,
    reason: z.string().min(3).max(500),
    kind: z.enum(["care", "promo"]).default("care"),
    orderId: uuid.optional(),
    careIssueId: uuid.optional(),
    /** Required for promo credit. */
    expiresAt: iso.optional(),
    idempotencyKey,
  }),
  output: z.object({ transaction: walletTransactionSchema, balanceMinor: z.number().int().nonnegative(), replayed: z.boolean() }),
  scope: "care:refund",
});

export const getCustomerWalletRoute = defineRoute({
  name: "get_customer_wallet",
  method: "GET",
  path: "/v1/ops/customers/:userId/wallet",
  input: z.object({ userId: uuid, limit: z.coerce.number().int().min(1).max(200).default(20), offset: z.coerce.number().int().min(0).default(0) }),
  output: z.object({ wallets: z.array(walletSchema), transactions: z.array(walletTransactionSchema) }),
  scope: "customers:read",
});
