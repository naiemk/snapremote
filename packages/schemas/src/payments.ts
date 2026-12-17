import { z } from "zod";
import { currencySchema, paymentIntentStateSchema, paymentRailSchema } from "./commerce.js";
import { defineRoute } from "./index.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
/** Minor units as a JSON number; the API refuses values beyond 2^53 rather than rounding. */
const minor = z.number().int();
const positiveMinor = z.number().int().positive();

export const REFUND_STATES = ["pending", "succeeded", "failed"] as const;
export const refundStateSchema = z.enum(REFUND_STATES);

export const paymentRefundSchema = z.object({
  id: uuid,
  paymentId: uuid,
  orderId: uuid,
  deliveryId: uuid.nullable(),
  rail: paymentRailSchema,
  state: refundStateSchema,
  amountMinor: positiveMinor,
  currency: currencySchema,
  reason: z.string(),
  providerRefundId: z.string().nullable(),
  createdBy: uuid.nullable(),
  createdAt: iso,
});
export type RefundDto = z.infer<typeof paymentRefundSchema>;

export const paymentSchema = z.object({
  id: uuid,
  intentId: uuid,
  orderId: uuid,
  rail: paymentRailSchema,
  providerPaymentId: z.string(),
  amountMinor: positiveMinor,
  currency: currencySchema,
  capturedAt: iso.nullable(),
  /** Sum of non-failed refunds. */
  refundedMinor: minor,
  /** amount - refunded: the most that can still be refunded. */
  refundableMinor: minor,
  createdAt: iso,
});
export type PaymentDto = z.infer<typeof paymentSchema>;

export const listPaymentsRoute = defineRoute({
  name: "list_payments",
  method: "GET",
  path: "/v1/payments",
  input: z.object({
    orderId: uuid.optional(),
    rail: paymentRailSchema.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  }),
  output: z.object({ payments: z.array(paymentSchema) }),
  scope: "payments:read",
});

export const getPaymentRoute = defineRoute({
  name: "get_payment",
  method: "GET",
  path: "/v1/payments/:id",
  input: z.object({ id: uuid }),
  output: paymentSchema.extend({ refunds: z.array(paymentRefundSchema), intentState: paymentIntentStateSchema }),
  scope: "payments:read",
});

export const refundPaymentRoute = defineRoute({
  name: "refund_payment",
  method: "POST",
  path: "/v1/payments/:id/refunds",
  input: z.object({
    id: uuid,
    amountMinor: positiveMinor,
    reason: z.string().min(3).max(500),
    deliveryId: uuid.optional(),
    /** Sent as the Idempotency-Key header over REST. Required. */
    idempotencyKey: z.string().min(8).max(128),
  }),
  output: z.object({ refund: paymentRefundSchema, replayed: z.boolean() }),
  scope: "payments:refund",
});

export const ledgerBalanceSchema = z.object({
  code: z.string(),
  name: z.string(),
  type: z.enum(["asset", "liability", "equity", "revenue", "expense", "other"]),
  currency: currencySchema,
  debitMinor: minor,
  creditMinor: minor,
});

export const trialBalanceRoute = defineRoute({
  name: "get_trial_balance",
  method: "GET",
  path: "/v1/ledger/trial-balance",
  input: z.object({ asOf: iso.optional() }),
  output: z.object({
    asOf: iso,
    accounts: z.array(ledgerBalanceSchema),
    totals: z.array(z.object({ currency: currencySchema, debitMinor: minor, creditMinor: minor, balanced: z.boolean() })),
  }),
  scope: "ledger:read",
});

export const accountStatementRoute = defineRoute({
  name: "get_account_statement",
  method: "GET",
  path: "/v1/ledger/accounts/:code/statement",
  input: z.object({
    code: z.string().regex(/^\d{4}$/),
    currency: currencySchema.default("USD"),
    from: iso.optional(),
    to: iso.optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100),
  }),
  output: z.object({
    code: z.string(),
    name: z.string(),
    currency: currencySchema,
    /** Balance before `from`, in the account's natural direction (debit-normal: debit - credit; otherwise credit - debit). */
    openingMinor: minor,
    closingMinor: minor,
    lines: z.array(
      z.object({
        entryId: uuid,
        postedAt: iso,
        postingKey: z.string(),
        sourceType: z.string(),
        sourceId: z.string(),
        memo: z.string().nullable(),
        debitMinor: minor,
        creditMinor: minor,
        balanceMinor: minor,
      }),
    ),
  }),
  scope: "ledger:read",
});
