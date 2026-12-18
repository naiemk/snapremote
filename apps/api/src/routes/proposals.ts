import { approveProposalRoute, listProposalsRoute, proposeResolutionRoute, rejectProposalRoute, type Proposal } from "@snapremote/schemas";
import { deliveries, orders, payments, proposals, refunds, type Db } from "@snapremote/db";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { recordAudit, type DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { getRails } from "../payments/rails.js";
import { refundPayment } from "../payments/service.js";
import { implement, type RouteImpl } from "../registry.js";
import { careRefundCapMinor } from "./care.js";
import { toRefundDto } from "./payments.js";

const pool = (db: DbExec) => db as unknown as Db;
type Row = typeof proposals.$inferSelect;
type Payload = { orderId: string; amountMinor: number; reason: string; deliveryId?: string; currency: string };

export const toProposalDto = (r: Row): Proposal => ({
  id: r.id,
  kind: r.kind as "refund",
  payload: r.payload as Payload as Proposal["payload"],
  status: r.status as Proposal["status"],
  proposedByType: r.proposedByType,
  proposedById: r.proposedById,
  decidedBy: r.decidedBy,
  decidedAt: r.decidedAt?.toISOString() ?? null,
  decisionNote: r.decisionNote,
  result: (r.result as Record<string, unknown> | null) ?? null,
  createdAt: r.createdAt.toISOString(),
});

async function load(db: DbExec, id: string): Promise<Row> {
  const [r] = await pool(db).select().from(proposals).where(eq(proposals.id, id)).limit(1);
  if (!r) throw new ApiError(404, "not_found", "Proposal not found");
  return r;
}

/** A payment of the order with enough left to refund the amount (oldest first), like the care refund path. */
async function refundTarget(db: DbExec, orderId: string, amount: bigint) {
  const pays = await pool(db).select().from(payments).where(eq(payments.orderId, orderId)).orderBy(payments.capturedAt);
  const rs = await pool(db).select({ paymentId: refunds.paymentId, amountMinor: refunds.amountMinor }).from(refunds).where(and(eq(refunds.orderId, orderId), ne(refunds.state, "failed")));
  const byPay = new Map<string, bigint>();
  for (const r of rs) byPay.set(r.paymentId, (byPay.get(r.paymentId) ?? 0n) + r.amountMinor);
  return pays.find((p) => p.amountMinor - (byPay.get(p.id) ?? 0n) >= amount);
}

const decider = (p: Principal | null) => {
  if (!p || p.type !== "staff") throw new ApiError(403, "human_required", "Only a signed-in staff member can decide proposals");
  return p;
};

async function executeRefund(db: DbExec, row: Row, principal: Principal): Promise<Row> {
  const pl = row.payload as Payload;
  const amount = BigInt(pl.amountMinor);
  const target = await refundTarget(db, pl.orderId, amount);
  if (!target) throw new ApiError(409, "refund_exceeds_payment", "Amount exceeds what is left to refund on this order");
  let out;
  try {
    out = await refundPayment(pool(db), getRails(), {
      paymentId: target.id,
      amountMinor: amount,
      reason: pl.reason,
      deliveryId: pl.deliveryId ?? null,
      idempotencyKey: `proposal:${row.id}`,
      actor: principal,
      onCreated: (tx, refund) => recordAudit(tx, { actor: principal, action: "payment.refund", entityType: "payment", entityId: target.id, after: { ...toRefundDto(refund), proposalId: row.id } }),
    });
  } catch (e) {
    if (e instanceof ApiError && e.status < 500) {
      await pool(db).update(proposals).set({ status: "failed", result: { error: e.code, message: e.message }, updatedAt: new Date() }).where(and(eq(proposals.id, row.id), eq(proposals.status, "approved"))).returning();
      await recordAudit(pool(db), { actor: principal, action: "proposal.fail", entityType: "proposal", entityId: row.id, after: { error: e.code } });
    }
    throw e;
  }
  const state = out.refund.state;
  const [r] = await pool(db)
    .update(proposals)
    .set({ status: state === "failed" ? "failed" : "executed", result: { refundId: out.refund.id, refundState: state }, updatedAt: new Date() })
    .where(and(eq(proposals.id, row.id), eq(proposals.status, "approved")))
    .returning();
  return r ?? (await load(db, row.id));
}

export const proposalRoutes: RouteImpl[] = [
  implement(proposeResolutionRoute, {
    tags: ["proposals"],
    handler: async ({ db, principal, input }) => {
      if (input.kind !== "refund") throw new ApiError(400, "unsupported_kind", "Only refund proposals are supported until credits ship with the wallet");
      const p = principal!;
      const [existing] = await pool(db).select().from(proposals).where(and(eq(proposals.proposedById, p.id), eq(proposals.idempotencyKey, input.idempotencyKey))).limit(1);
      const [o] = await pool(db).select({ id: orders.id, currency: orders.currency }).from(orders).where(eq(orders.id, input.orderId)).limit(1);
      if (!o) throw new ApiError(404, "not_found", "Order not found");
      if (input.deliveryId) {
        const [d] = await pool(db).select({ id: deliveries.id }).from(deliveries).where(and(eq(deliveries.id, input.deliveryId), eq(deliveries.orderId, o.id))).limit(1);
        if (!d) throw new ApiError(400, "invalid_delivery", "Delivery does not belong to the order");
      }
      const payload: Payload = { orderId: o.id, amountMinor: input.amountMinor, reason: input.reason, ...(input.deliveryId ? { deliveryId: input.deliveryId } : {}), currency: o.currency };
      if (existing) {
        const prior = existing.payload as Payload;
        if (prior.orderId !== payload.orderId || prior.amountMinor !== payload.amountMinor || prior.reason !== payload.reason || prior.deliveryId !== payload.deliveryId) throw new ApiError(409, "idempotency_conflict", "Idempotency key was used with different parameters");
        return toProposalDto(existing);
      }
      const [row] = await pool(db).insert(proposals).values({ kind: "refund", payload, proposedByType: p.type, proposedById: p.id, idempotencyKey: input.idempotencyKey }).returning();
      return toProposalDto(row!);
    },
    audit: {
      action: "proposal.create",
      entityType: "proposal",
      entityId: (_i, o) => o.id,
      // A replay returns the existing proposal: no second audit row.
      before: async ({ db, input, principal }) => {
        const [e] = await pool(db).select({ id: proposals.id }).from(proposals).where(and(eq(proposals.proposedById, principal!.id), eq(proposals.idempotencyKey, input.idempotencyKey))).limit(1);
        return e ?? null;
      },
      skip: (before) => Boolean(before),
    },
  }),

  implement(listProposalsRoute, {
    tags: ["proposals"],
    handler: async ({ db, input }) => {
      const rows = await pool(db).select().from(proposals).where(input.status ? eq(proposals.status, input.status) : undefined).orderBy(desc(proposals.createdAt)).limit(input.limit).offset(input.offset);
      return { proposals: rows.map(toProposalDto) };
    },
  }),

  implement(approveProposalRoute, {
    tags: ["proposals"],
    handler: async ({ db, principal, input }) => {
      const staff = decider(principal);
      let row = await load(db, input.id);
      if (row.status === "rejected") throw new ApiError(409, "proposal_rejected", "This proposal was rejected");
      if (row.status === "executed" || row.status === "failed") return toProposalDto(row);
      if (row.status === "pending") {
        const pl = row.payload as Payload;
        // Refuse before changing state: an over-cap or over-payment proposal stays pending for an admin or a reject.
        if (!staff.roles.includes("admin")) {
          const cap = careRefundCapMinor(pl.currency);
          if (cap === null) throw new ApiError(422, "refund_cap_unconfigured", `No refund limit is configured for ${pl.currency}; ask an admin`);
          if (pl.amountMinor > cap) throw new ApiError(403, "refund_limit_exceeded", `Your role can approve up to ${cap} minor units per refund; ask an admin for more`);
        }
        if (!(await refundTarget(db, pl.orderId, BigInt(pl.amountMinor)))) throw new ApiError(409, "refund_exceeds_payment", "Amount exceeds what is left to refund on this order");
        const [claimed] = await pool(db)
          .update(proposals)
          .set({ status: "approved", decidedBy: staff.id, decidedAt: sql`now()`, decisionNote: input.note ?? null, updatedAt: new Date() })
          .where(and(eq(proposals.id, row.id), eq(proposals.status, "pending")))
          .returning();
        if (claimed) {
          await recordAudit(pool(db), { actor: staff, action: "proposal.approve", entityType: "proposal", entityId: row.id, after: toProposalDto(claimed) });
          row = claimed;
        } else row = await load(db, row.id);
      }
      if (row.status === "rejected") throw new ApiError(409, "proposal_rejected", "This proposal was rejected");
      if (row.status !== "approved") return toProposalDto(row);
      // Approved but not yet executed (first call, a concurrent call, or a crash): the refund key makes execution once-only.
      return toProposalDto(await executeRefund(db, row, staff));
    },
    audit: { manual: true, action: "proposal.approve", entityType: "proposal", entityId: (i) => i.id },
  }),

  implement(rejectProposalRoute, {
    tags: ["proposals"],
    handler: async ({ db, principal, input }) => {
      const staff = decider(principal);
      const row = await load(db, input.id);
      if (row.status === "rejected") return toProposalDto(row);
      if (row.status !== "pending") throw new ApiError(409, "proposal_decided", `This proposal is already ${row.status}`);
      const [r] = await pool(db)
        .update(proposals)
        .set({ status: "rejected", decidedBy: staff.id, decidedAt: sql`now()`, decisionNote: input.note ?? null, updatedAt: new Date() })
        .where(and(eq(proposals.id, row.id), eq(proposals.status, "pending")))
        .returning();
      if (!r) throw new ApiError(409, "proposal_decided", "This proposal was decided at the same time");
      await recordAudit(pool(db), { actor: staff, action: "proposal.reject", entityType: "proposal", entityId: row.id, after: toProposalDto(r) });
      return toProposalDto(r);
    },
    audit: { manual: true, action: "proposal.reject", entityType: "proposal", entityId: (i) => i.id },
  }),
];
