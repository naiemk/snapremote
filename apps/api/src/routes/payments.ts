import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { listPaymentsRoute, getPaymentRoute, refundPaymentRoute, type PaymentDto, type RefundDto } from "@snapremote/schemas";
import { paymentIntents, payments, refunds, type Db } from "@snapremote/db";
import { ApiError } from "../errors.js";
import { recordAudit } from "../audit.js";
import { getRails } from "../payments/rails.js";
import { refundPayment, type Conn, type PaymentRow, type RefundRow } from "../payments/service.js";
import { implement, type RouteImpl } from "../registry.js";

/** API amounts are JSON numbers; refuse to round anything beyond 2^53. */
export function num(v: bigint): number {
  if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < BigInt(Number.MIN_SAFE_INTEGER)) throw new ApiError(500, "amount_overflow", "Amount exceeds the safe integer range");
  return Number(v);
}

export const toRefundDto = (r: RefundRow): RefundDto => ({
  id: r.id,
  paymentId: r.paymentId,
  orderId: r.orderId,
  deliveryId: r.deliveryId,
  rail: r.rail,
  state: r.state,
  amountMinor: num(r.amountMinor),
  currency: r.currency,
  reason: r.reason,
  providerRefundId: r.providerRefundId,
  createdBy: r.createdBy,
  createdAt: r.createdAt.toISOString(),
});

const toPaymentDto = (p: PaymentRow, refunded: bigint): PaymentDto => ({
  id: p.id,
  intentId: p.intentId,
  orderId: p.orderId,
  rail: p.rail,
  providerPaymentId: p.providerPaymentId,
  amountMinor: num(p.amountMinor),
  currency: p.currency,
  capturedAt: p.capturedAt?.toISOString() ?? null,
  refundedMinor: num(refunded),
  refundableMinor: num(p.amountMinor - refunded),
  createdAt: p.createdAt.toISOString(),
});

async function refundedByPayment(db: Conn, ids: string[]): Promise<Map<string, bigint>> {
  const out = new Map<string, bigint>();
  if (!ids.length) return out;
  const rows = await db
    .select({ id: refunds.paymentId, s: sql<string>`sum(${refunds.amountMinor})::text` })
    .from(refunds)
    .where(and(inArray(refunds.paymentId, ids), sql`${refunds.state} <> 'failed'`))
    .groupBy(refunds.paymentId);
  for (const r of rows) out.set(r.id, BigInt(r.s));
  return out;
}

export const paymentRouteImpls: RouteImpl[] = [
  implement(listPaymentsRoute, {
    tags: ["payments"],
    handler: async ({ db, input }) => {
      const c = db as unknown as Conn;
      const conds: SQL[] = [];
      if (input.orderId) conds.push(eq(payments.orderId, input.orderId));
      if (input.rail) conds.push(eq(payments.rail, input.rail));
      const rows = await c.select().from(payments).where(conds.length ? and(...conds) : undefined).orderBy(desc(payments.createdAt)).limit(input.limit).offset(input.offset);
      const refunded = await refundedByPayment(c, rows.map((r) => r.id));
      return { payments: rows.map((p) => toPaymentDto(p, refunded.get(p.id) ?? 0n)) };
    },
  }),

  implement(getPaymentRoute, {
    tags: ["payments"],
    handler: async ({ db, input }) => {
      const c = db as unknown as Conn;
      const [p] = await c.select().from(payments).where(eq(payments.id, input.id)).limit(1);
      if (!p) throw new ApiError(404, "not_found", "Payment not found");
      const rs = await c.select().from(refunds).where(eq(refunds.paymentId, p.id)).orderBy(refunds.createdAt);
      const [intent] = await c.select({ state: paymentIntents.state }).from(paymentIntents).where(eq(paymentIntents.id, p.intentId)).limit(1);
      const refunded = rs.filter((r) => r.state !== "failed").reduce((a, r) => a + r.amountMinor, 0n);
      return { ...toPaymentDto(p, refunded), refunds: rs.map(toRefundDto), intentState: intent!.state };
    },
  }),

  implement(refundPaymentRoute, {
    tags: ["payments"],
    handler: async ({ db, input, principal }) => {
      const out = await refundPayment(db as unknown as Db, getRails(), {
        paymentId: input.id,
        amountMinor: BigInt(input.amountMinor),
        reason: input.reason,
        deliveryId: input.deliveryId,
        idempotencyKey: input.idempotencyKey,
        actor: principal,
        // tx1 of the refund: the audit row commits with the pending refund row, before the provider is called.
        onCreated: (tx, refund) =>
          recordAudit(tx, { actor: principal, action: "payment.refund", entityType: "payment", entityId: input.id, after: toRefundDto(refund) }),
      });
      return { refund: toRefundDto(out.refund), replayed: out.replayed };
    },
    audit: {
      action: "payment.refund",
      entityType: "payment",
      entityId: (i) => i.id,
      manual: true,
      after: (o) => o.refund,
    },
  }),
];
