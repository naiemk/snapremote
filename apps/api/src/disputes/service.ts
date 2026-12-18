import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { deliveries, disputeEvidence, disputes, orders, payments, proofsOfDelivery, refunds, type Db } from "@snapremote/db";
import { money, type Money } from "@snapremote/money";
import type { Dispute, DisputeEvidence, DisputeState } from "@snapremote/schemas";
import { recordAudit, type DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { postJournal } from "../ledger/post.js";
import { disputeFeeEntry, disputeHoldEntry, disputeLossEntry, disputeReleaseEntry } from "../ledger/rules.js";
import type { RailName, WebhookEvent } from "../payments/rail.js";

type DisputeRow = typeof disputes.$inferSelect;
type EvidenceRow = typeof disputeEvidence.$inferSelect;
type DisputeEvent = Extract<WebhookEvent, { kind: "dispute_update" }>;

export type DisputeApplyResult = "opened" | "updated" | "resolved" | "replayed" | "flagged";

const num = (v: bigint): number => {
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new ApiError(500, "amount_overflow", "Amount exceeds the safe integer range");
  return Number(v);
};

const OPEN_STATES: readonly string[] = ["open", "evidence_submitted"];

export function disputeDto(r: DisputeRow, extra: { orderRef: string | null; evidenceCount: number }): Dispute {
  return {
    id: r.id,
    rail: r.rail,
    providerDisputeId: r.providerDisputeId,
    paymentId: r.paymentId,
    orderId: r.orderId,
    orderNumber: extra.orderRef,
    currency: r.currency,
    amountMinor: num(r.amountMinor),
    feeMinor: num(r.feeMinor),
    reason: r.reason,
    state: r.state as DisputeState,
    responseDueAt: r.responseDueAt?.toISOString() ?? null,
    openedAt: r.openedAt.toISOString(),
    resolvedAt: r.resolvedAt?.toISOString() ?? null,
    outcome: r.outcome,
    lostMinor: r.lostMinor === null ? null : num(r.lostMinor),
    flag: r.flag,
    evidenceCount: extra.evidenceCount,
  };
}

export function evidenceDto(r: EvidenceRow): DisputeEvidence {
  return { id: r.id, disputeId: r.disputeId, kind: r.kind as DisputeEvidence["kind"], mediaId: r.mediaId, note: r.note, createdBy: r.createdBy, createdAt: r.createdAt.toISOString() };
}

/** Loads one dispute as a DTO (with order ref and evidence count). */
export async function loadDispute(db: DbExec, id: string): Promise<{ row: DisputeRow; dto: Dispute }> {
  const [row] = await db.select().from(disputes).where(eq(disputes.id, id)).limit(1);
  if (!row) throw new ApiError(404, "not_found", "Dispute not found");
  return { row, dto: await toDto(db, row) };
}

async function toDto(db: DbExec, row: DisputeRow): Promise<Dispute> {
  const [o] = row.orderId ? await db.select({ ref: orders.ref }).from(orders).where(eq(orders.id, row.orderId)).limit(1) : [];
  const [c] = await db.select({ n: sql<number>`count(*)::int` }).from(disputeEvidence).where(eq(disputeEvidence.disputeId, row.id));
  return disputeDto(row, { orderRef: o?.ref ?? null, evidenceCount: c?.n ?? 0 });
}

export async function listDisputes(db: DbExec, a: { state?: DisputeState | undefined; limit: number; offset: number }): Promise<Dispute[]> {
  const rows = await db
    .select()
    .from(disputes)
    .where(a.state ? eq(disputes.state, a.state) : undefined)
    .orderBy(desc(disputes.openedAt))
    .limit(a.limit)
    .offset(a.offset);
  return Promise.all(rows.map((r) => toDto(db, r)));
}

/** Everything we can say in our own defence, assembled from the order, the payment, proof of delivery and the gift message. */
export async function disputePack(db: DbExec, row: DisputeRow) {
  const [o] = row.orderId ? await db.select({ ref: orders.ref, total: orders.totalMinor }).from(orders).where(eq(orders.id, row.orderId)).limit(1) : [];
  const [p] = row.paymentId ? await db.select().from(payments).where(eq(payments.id, row.paymentId)).limit(1) : [];
  const dels = row.orderId ? await db.select({ id: deliveries.id, giftMessage: deliveries.giftMessage }).from(deliveries).where(eq(deliveries.orderId, row.orderId)) : [];
  const pods = [];
  for (const d of dels) {
    const [pod] = await db.select().from(proofsOfDelivery).where(eq(proofsOfDelivery.deliveryId, d.id)).limit(1);
    if (pod) pods.push({ deliveryId: d.id, recipientName: pod.recipientName, signedAt: pod.signedAt.toISOString(), photoMediaId: pod.photoMediaId });
  }
  return {
    orderNumber: o?.ref ?? null,
    orderTotalMinor: o ? num(o.total) : null,
    payment: p ? { id: p.id, providerPaymentId: p.providerPaymentId, amountMinor: num(p.amountMinor), currency: p.currency, capturedAt: p.capturedAt?.toISOString() ?? null } : null,
    proofOfDelivery: pods,
    giftMessages: dels.map((d) => d.giftMessage).filter((m): m is string => !!m),
  };
}

export async function listEvidence(db: DbExec, disputeId: string): Promise<DisputeEvidence[]> {
  const rows = await db.select().from(disputeEvidence).where(eq(disputeEvidence.disputeId, disputeId)).orderBy(disputeEvidence.createdAt);
  return rows.map(evidenceDto);
}

export async function addEvidence(
  db: DbExec,
  a: { disputeId: string; kind: DisputeEvidence["kind"]; mediaId?: string | undefined; note?: string | undefined; actor: Principal; idempotencyKey: string },
): Promise<{ evidence: EvidenceRow; replayed: boolean }> {
  const key = `${a.disputeId}:${a.actor.id}:${a.idempotencyKey}`;
  const [byKey] = await db.select().from(disputeEvidence).where(eq(disputeEvidence.idempotencyKey, key)).limit(1);
  if (byKey) return { evidence: byKey, replayed: true };
  const [d] = await db.select().from(disputes).where(eq(disputes.id, a.disputeId)).for("update").limit(1);
  if (!d) throw new ApiError(404, "not_found", "Dispute not found");
  if (!OPEN_STATES.includes(d.state)) throw new ApiError(409, "dispute_closed", "The dispute is already resolved");
  const [row] = await db
    .insert(disputeEvidence)
    .values({ disputeId: d.id, kind: a.kind, mediaId: a.mediaId ?? null, note: a.note ?? null, createdBy: a.actor.id, idempotencyKey: key })
    .onConflictDoNothing()
    .returning();
  if (!row) {
    const [again] = await db.select().from(disputeEvidence).where(eq(disputeEvidence.idempotencyKey, key)).limit(1);
    if (!again) throw new ApiError(409, "conflict", "Evidence could not be recorded, retry");
    return { evidence: again, replayed: true };
  }
  return { evidence: row, replayed: false };
}

/** open -> evidence_submitted. Sending the pack to the rail's dispute API is a later step; this records that staff are done. */
export async function submitEvidence(db: DbExec, a: { disputeId: string }): Promise<{ dispute: Dispute; replayed: boolean }> {
  const [d] = await db.select().from(disputes).where(eq(disputes.id, a.disputeId)).for("update").limit(1);
  if (!d) throw new ApiError(404, "not_found", "Dispute not found");
  if (d.state === "evidence_submitted") return { dispute: await toDto(db, d), replayed: true };
  if (d.state !== "open") throw new ApiError(409, "dispute_closed", "The dispute is already resolved");
  const [c] = await db.select({ n: sql<number>`count(*)::int` }).from(disputeEvidence).where(eq(disputeEvidence.disputeId, d.id));
  if (!c || c.n === 0) throw new ApiError(422, "no_evidence", "Add at least one piece of evidence before submitting");
  const [u] = await db.update(disputes).set({ state: "evidence_submitted", updatedAt: new Date() }).where(eq(disputes.id, d.id)).returning();
  return { dispute: await toDto(db, u!), replayed: false };
}

/** Human decision: give the dispute up and book the loss. */
export async function acceptDispute(db: DbExec, a: { disputeId: string }): Promise<{ dispute: Dispute; replayed: boolean }> {
  const [d] = await db.select().from(disputes).where(eq(disputes.id, a.disputeId)).for("update").limit(1);
  if (!d) throw new ApiError(404, "not_found", "Dispute not found");
  if (d.state === "accepted") return { dispute: await toDto(db, d), replayed: true };
  if (!OPEN_STATES.includes(d.state)) throw new ApiError(409, "dispute_closed", "The dispute is already resolved");
  const [u] = await db
    .update(disputes)
    .set({ state: "accepted", outcome: "accepted", lostMinor: d.amountMinor, resolvedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(disputes.id, d.id), inArray(disputes.state, [...OPEN_STATES])))
    .returning();
  if (!u) throw new ApiError(409, "dispute_closed", "The dispute is already resolved");
  await postJournal(db, disputeLossEntry({ disputeId: d.id, amount: money(d.amountMinor, d.currency) }));
  return { dispute: await toDto(db, u), replayed: false };
}

/** Refunds and wallet credits on an order wait for its dispute: money is already out (open) or written off (lost, accepted). */
export async function assertNoBlockingDispute(db: DbExec, a: { orderId?: string | null; paymentId?: string | null }): Promise<void> {
  const conds = [a.orderId ? eq(disputes.orderId, a.orderId) : undefined, a.paymentId ? eq(disputes.paymentId, a.paymentId) : undefined].filter((c) => c !== undefined);
  if (conds.length === 0) return;
  const [d] = await db
    .select({ id: disputes.id, state: disputes.state })
    .from(disputes)
    .where(and(sql`(${sql.join(conds, sql` or `)})`, inArray(disputes.state, ["open", "evidence_submitted", "lost", "accepted"])))
    .limit(1);
  if (d) throw new ApiError(409, "dispute_blocks_refund", `The order has a dispute (${d.state}); refunds and credits are held until it is won`);
}

async function setFlag(db: DbExec, id: string, flag: string): Promise<void> {
  // Resolution-time flags are critical and replace any creation-time flag (e.g. no_payment, a warning).
  await db.update(disputes).set({ flag, updatedAt: new Date() }).where(eq(disputes.id, id));
}

async function audit(db: DbExec, action: string, d: DisputeRow, extra: Record<string, unknown> = {}): Promise<void> {
  await recordAudit(db, { actor: null, system: true, action, entityType: "dispute", entityId: d.id, after: { state: d.state, providerDisputeId: d.providerDisputeId, amountMinor: d.amountMinor.toString(), currency: d.currency, ...extra } });
}

/**
 * Applies a verified rail dispute event. Idempotent (rail + provider dispute id is unique, postings are keyed) and
 * order-tolerant: an UPDATED or RESOLVED event for a dispute we have not seen creates it first.
 */
export async function applyDisputeEvent(db: Db, rail: RailName, ev: DisputeEvent): Promise<DisputeApplyResult> {
  if (ev.amount.amountMinor <= 0n) return "flagged";
  return db.transaction(async (tx): Promise<DisputeApplyResult> => {
    // Serialise on the dispute so concurrent deliveries of the same event apply once; the row lock below orders us against staff actions.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`dispute:${rail}:${ev.providerDisputeId}`}))`);
    let [d] = await tx.select().from(disputes).where(and(eq(disputes.rail, rail), eq(disputes.providerDisputeId, ev.providerDisputeId))).for("update").limit(1);
    let created = false;
    if (!d) {
      const [pay] = ev.providerPaymentId
        ? await tx.select({ id: payments.id, orderId: payments.orderId, amountMinor: payments.amountMinor, currency: payments.currency }).from(payments).where(and(eq(payments.rail, rail), eq(payments.providerPaymentId, ev.providerPaymentId))).limit(1)
        : [];
      let flag: string | null = null;
      if (!pay) flag = "no_payment";
      else if (pay.currency !== ev.amount.currency) flag = "currency_mismatch";
      else {
        const [r] = await tx.select({ s: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` }).from(refunds).where(and(eq(refunds.paymentId, pay.id), sql`${refunds.state} <> 'failed'`));
        if (ev.amount.amountMinor > pay.amountMinor - BigInt(r!.s)) flag = "amount_exceeds_payment";
      }
      [d] = await tx
        .insert(disputes)
        .values({
          rail,
          providerDisputeId: ev.providerDisputeId,
          paymentId: pay?.id ?? null,
          orderId: pay?.orderId ?? null,
          currency: ev.amount.currency,
          amountMinor: ev.amount.amountMinor,
          feeMinor: ev.fee?.amountMinor ?? 0n,
          reason: ev.reason,
          responseDueAt: ev.responseDueAt,
          flag,
          raw: JSON.parse(JSON.stringify(ev.raw ?? null, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v))),
        })
        .returning();
      created = true;
      const amount: Money = money(d!.amountMinor, d!.currency);
      await postJournal(tx, disputeHoldEntry({ disputeId: d!.id, amount }));
      const fee = disputeFeeEntry({ disputeId: d!.id, fee: ev.fee });
      if (fee) await postJournal(tx, fee);
      await audit(tx, "dispute.opened", d!, { reason: ev.reason, responseDueAt: ev.responseDueAt?.toISOString() ?? null, flag });
    }
    const row = d!;
    const amount = money(row.amountMinor, row.currency);

    if (ev.event === "opened" || ev.event === "updated") {
      if (created) return "opened";
      if (!OPEN_STATES.includes(row.state)) return "replayed";
      const due = ev.responseDueAt ?? row.responseDueAt;
      const reason = ev.reason ?? row.reason;
      if (due?.getTime() === row.responseDueAt?.getTime() && reason === row.reason) return "replayed";
      await tx.update(disputes).set({ responseDueAt: due, reason, updatedAt: new Date() }).where(eq(disputes.id, row.id));
      return "updated";
    }

    if (ev.event === "resolved_unknown") {
      // A final code we do not know: leave the dispute open and tell a person.
      await setFlag(tx, row.id, "unknown_outcome");
      await audit(tx, "dispute.unknown_outcome", row, { outcomeCode: ev.outcomeCode });
      return "flagged";
    }

    // Resolution. The buyer keeps `lost` of the amount; the rest comes back.
    const won = ev.event === "resolved_won";
    if (won && ev.lostAmount && ev.lostAmount.amountMinor > 0n) {
      // A "won" code that still says money went to the buyer: never guess which is true.
      await setFlag(tx, row.id, "won_with_refund");
      await audit(tx, "dispute.won_with_refund", row, { outcomeCode: ev.outcomeCode, lostMinor: ev.lostAmount.amountMinor.toString() });
      return "flagged";
    }
    const lost = won ? 0n : ev.lostAmount && ev.lostAmount.amountMinor > 0n ? ev.lostAmount.amountMinor : row.amountMinor;
    if (row.state === (won ? "won" : "lost") || (!won && row.state === "accepted")) return "replayed";
    if (!OPEN_STATES.includes(row.state)) {
      // Won after we booked a loss (or the reverse): money and books disagree, a person decides.
      await setFlag(tx, row.id, "resolution_conflict");
      await audit(tx, "dispute.resolution_conflict", row, { event: ev.event, outcomeCode: ev.outcomeCode });
      return "flagged";
    }
    if (lost < 0n || lost > row.amountMinor || (ev.lostAmount && ev.lostAmount.currency !== row.currency)) {
      await setFlag(tx, row.id, "invalid_outcome_amount");
      await audit(tx, "dispute.invalid_outcome_amount", row, { event: ev.event, lostMinor: lost.toString() });
      return "flagged";
    }
    const [u] = await tx
      .update(disputes)
      .set({ state: won ? "won" : "lost", outcome: won ? "seller_favour" : "buyer_favour", lostMinor: lost, resolvedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(disputes.id, row.id), inArray(disputes.state, [...OPEN_STATES])))
      .returning();
    if (!u) return "flagged";
    if (lost > 0n) await postJournal(tx, disputeLossEntry({ disputeId: row.id, amount: money(lost, row.currency) }));
    if (amount.amountMinor - lost > 0n) await postJournal(tx, disputeReleaseEntry({ disputeId: row.id, amount: money(amount.amountMinor - lost, row.currency) }));
    await audit(tx, won ? "dispute.won" : "dispute.lost", u, { lostMinor: lost.toString(), outcomeCode: ev.outcomeCode });
    return "resolved";
  });
}
