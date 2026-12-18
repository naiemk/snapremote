import {
  CARE_MACROS,
  CARE_REFUND_CAP_MAJOR,
  createCareIssueRoute,
  getCustomer360Route,
  getMyCareIssueRoute,
  getOpsCareIssueRoute,
  listCareMacrosRoute,
  listCustomersRoute,
  listMyCareIssuesRoute,
  listOpsCareIssuesRoute,
  replyCareIssueRoute,
  replyMyCareIssueRoute,
  resolveCareIssueRoute,
  triageCareIssueRoute,
  type BuyerCareIssue,
  type CareIssue,
  type OpsCareIssue,
  type OpsCareIssueSummary,
} from "@snapremote/schemas";
import { exponent } from "@snapremote/money";
import { careIssues, careMessages, deliveries, orderItems, orders, payments, proofsOfDelivery, recipients, refunds, users, type Db } from "@snapremote/db";
import { and, desc, eq, ilike, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { recordAudit, type DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { getRails } from "../payments/rails.js";
import { refundPayment } from "../payments/service.js";
import { implement, type RouteImpl } from "../registry.js";
import { walletCreditedOnOrder } from "../wallet/core.js";
import { num, toRefundDto } from "./payments.js";

/** The cap in minor units for a currency, or null when none is configured (the caller must refuse, not guess). */
export function careRefundCapMinor(currency: string): number | null {
  const major = CARE_REFUND_CAP_MAJOR[currency];
  return major === undefined ? null : major * 10 ** exponent(currency);
}

type Conn = Db; // read/write queries share the drizzle query builder surface with transactions
const c = (db: DbExec) => db as unknown as Conn;
type IssueRow = typeof careIssues.$inferSelect;
type MessageRow = typeof careMessages.$inferSelect;

function buyerId(p: Principal | null): string {
  if (!p || p.type !== "user") throw new ApiError(403, "forbidden", "Only buyer accounts can use support issues");
  return p.id;
}

const msgDto = (m: MessageRow) => ({
  id: m.id,
  authorKind: m.authorKind as "buyer" | "staff",
  body: m.body,
  attachments: (m.attachments as string[]) ?? [],
  internal: m.internal,
  createdAt: m.createdAt.toISOString(),
});

async function issueSummaries(db: DbExec, rows: IssueRow[]): Promise<CareIssue[]> {
  if (rows.length === 0) return [];
  const orderIds = [...new Set(rows.map((r) => r.orderId))];
  const dIds = [...new Set(rows.flatMap((r) => (r.deliveryId ? [r.deliveryId] : [])))];
  const os = await c(db).select({ id: orders.id, ref: orders.ref }).from(orders).where(sql`${orders.id} in ${orderIds}`);
  const ds = dIds.length ? await c(db).select({ id: deliveries.id, ref: deliveries.ref }).from(deliveries).where(sql`${deliveries.id} in ${dIds}`) : [];
  const oRef = new Map(os.map((o) => [o.id, o.ref]));
  const dRef = new Map(ds.map((d) => [d.id, d.ref]));
  return rows.map((r) => ({
    id: r.id,
    ref: r.ref,
    orderId: r.orderId,
    orderRef: oRef.get(r.orderId) ?? "",
    deliveryId: r.deliveryId,
    deliveryRef: r.deliveryId ? (dRef.get(r.deliveryId) ?? null) : null,
    orderItemId: r.orderItemId,
    category: r.category as CareIssue["category"],
    status: r.status as CareIssue["status"],
    subject: r.subject,
    resolution: r.resolution as CareIssue["resolution"],
    resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

async function opsSummaries(db: DbExec, rows: IssueRow[]): Promise<OpsCareIssueSummary[]> {
  const base = await issueSummaries(db, rows);
  return base.map((b, i) => ({ ...b, userId: rows[i]!.userId, assigneeId: rows[i]!.assigneeId }));
}

async function buyerIssue(db: DbExec, row: IssueRow): Promise<BuyerCareIssue> {
  const [s] = await issueSummaries(db, [row]);
  const ms = await c(db).select().from(careMessages).where(and(eq(careMessages.issueId, row.id), eq(careMessages.internal, false))).orderBy(careMessages.createdAt);
  return { ...s!, messages: ms.map(msgDto) };
}

async function paidAndRefunded(db: DbExec, orderId: string) {
  const pays = await c(db).select().from(payments).where(eq(payments.orderId, orderId)).orderBy(payments.capturedAt);
  const rs = await c(db).select({ paymentId: refunds.paymentId, amountMinor: refunds.amountMinor }).from(refunds).where(and(eq(refunds.orderId, orderId), ne(refunds.state, "failed")));
  const byPay = new Map<string, bigint>();
  for (const r of rs) byPay.set(r.paymentId, (byPay.get(r.paymentId) ?? 0n) + r.amountMinor);
  return pays.map((p) => ({ payment: p, remaining: p.amountMinor - (byPay.get(p.id) ?? 0n) }));
}

async function opsIssue(db: DbExec, row: IssueRow): Promise<OpsCareIssue> {
  const [s] = await opsSummaries(db, [row]);
  const [buyer] = await c(db).select({ id: users.id, name: users.name, email: users.email }).from(users).where(eq(users.id, row.userId)).limit(1);
  const [o] = await c(db).select().from(orders).where(eq(orders.id, row.orderId)).limit(1);
  const pr = await paidAndRefunded(db, row.orderId);
  const refundable = pr.reduce((a, p) => a + (p.remaining > 0n ? p.remaining : 0n), 0n);
  const [it] = row.orderItemId ? await c(db).select().from(orderItems).where(eq(orderItems.id, row.orderItemId)).limit(1) : [];
  const [pod] = row.deliveryId ? await c(db).select().from(proofsOfDelivery).where(eq(proofsOfDelivery.deliveryId, row.deliveryId)).limit(1) : [];
  const ms = await c(db).select().from(careMessages).where(eq(careMessages.issueId, row.id)).orderBy(careMessages.createdAt);
  return {
    ...s!,
    buyer: { id: buyer!.id, name: buyer!.name, email: buyer!.email },
    resolutionNote: row.resolutionNote,
    refundId: row.refundId,
    resolvedBy: row.resolvedBy,
    order: { id: o!.id, ref: o!.ref, state: o!.state, currency: o!.currency, totalMinor: num(o!.totalMinor), refundableMinor: num(refundable) },
    item: it ? { id: it.id, name: it.nameSnapshot as Record<string, string>, qty: it.qty, lineTotalMinor: num(it.lineTotalMinor) } : null,
    proofOfDelivery: pod ? { photoMediaId: pod.photoMediaId, recipientName: pod.recipientName, signedAt: pod.signedAt.toISOString() } : null,
    messages: ms.map(msgDto),
  };
}

async function loadIssue(db: DbExec, id: string, forUser?: string): Promise<IssueRow> {
  const conds = [eq(careIssues.id, id)];
  if (forUser) conds.push(eq(careIssues.userId, forUser));
  const [r] = await c(db).select().from(careIssues).where(and(...conds)).limit(1);
  if (!r) throw new ApiError(404, "not_found", "Issue not found");
  return r;
}

/** Token principals are not users: their ids would break the users FK, so they author as null (the audit row names the token). */
const staffId = (p: Principal | null) => (p && p.type === "staff" ? p.id : null);

/**
 * Evidence photos must be uploaded through our own media service: https, no credentials in the URL, a host we serve
 * media from (PUBLIC_BASE_URL's host plus CARE_EVIDENCE_HOSTS, comma separated) and the /v1/media/ path.
 */
function assertEvidenceUrls(urls: readonly string[]): void {
  if (urls.length === 0) return;
  const hosts = new Set<string>((process.env.CARE_EVIDENCE_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean));
  try {
    if (process.env.PUBLIC_BASE_URL) hosts.add(new URL(process.env.PUBLIC_BASE_URL).host.toLowerCase());
  } catch {
    /* ignore a malformed base URL: the explicit list still applies */
  }
  for (const raw of urls) {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      throw new ApiError(400, "validation_error", "Evidence must be a valid URL");
    }
    if (u.protocol !== "https:" || u.username || u.password || !hosts.has(u.host.toLowerCase()) || !u.pathname.startsWith("/v1/media/")) {
      throw new ApiError(400, "validation_error", "Evidence must be an https link to an image uploaded through SnapRemote");
    }
  }
}

const newRef = () => `CI-${randomBytes(4).toString("hex").toUpperCase()}`;

export const careRoutes: RouteImpl[] = [
  // ---- buyer ----
  implement(createCareIssueRoute, {
    tags: ["care"],
    handler: async ({ db, principal, input }) => {
      const uid = buyerId(principal);
      const [prior] = await c(db).select().from(careIssues).where(and(eq(careIssues.userId, uid), eq(careIssues.idempotencyKey, input.idempotencyKey))).limit(1);
      if (prior) return { issue: await buyerIssue(db, prior), replayed: true };
      assertEvidenceUrls(input.attachments);
      const [o] = await c(db).select().from(orders).where(and(eq(orders.id, input.orderId), eq(orders.userId, uid))).limit(1);
      if (!o) throw new ApiError(404, "not_found", "Order not found");
      if (input.deliveryId) {
        const [d] = await c(db).select({ id: deliveries.id }).from(deliveries).where(and(eq(deliveries.id, input.deliveryId), eq(deliveries.orderId, o.id))).limit(1);
        if (!d) throw new ApiError(404, "not_found", "Delivery not found");
      }
      if (input.orderItemId) {
        const conds = [eq(orderItems.id, input.orderItemId), eq(orderItems.orderId, o.id)];
        if (input.deliveryId) conds.push(eq(orderItems.deliveryId, input.deliveryId));
        const [it] = await c(db).select({ id: orderItems.id }).from(orderItems).where(and(...conds)).limit(1);
        if (!it) throw new ApiError(404, "not_found", "Order line not found");
      }
      const [row] = await c(db)
        .insert(careIssues)
        .values({
          ref: newRef(),
          userId: uid,
          orderId: o.id,
          deliveryId: input.deliveryId ?? null,
          orderItemId: input.orderItemId ?? null,
          category: input.category,
          subject: input.message.slice(0, 120),
          idempotencyKey: input.idempotencyKey,
        })
        .onConflictDoNothing()
        .returning();
      if (!row) {
        // A concurrent request with the same key won the insert: replay it.
        const [won] = await c(db).select().from(careIssues).where(and(eq(careIssues.userId, uid), eq(careIssues.idempotencyKey, input.idempotencyKey))).limit(1);
        if (!won) throw new ApiError(409, "conflict", "Could not create the issue; retry");
        return { issue: await buyerIssue(db, won), replayed: true };
      }
      await c(db).insert(careMessages).values({ issueId: row.id, authorKind: "buyer", authorId: uid, body: input.message, attachments: input.attachments });
      return { issue: await buyerIssue(db, row), replayed: false };
    },
    audit: { action: "care.issue.create", entityType: "care_issue", entityId: (_i, o) => o.issue.id, after: (o) => ({ ref: o.issue.ref, orderId: o.issue.orderId, category: o.issue.category }), skip: (_b, o) => o.replayed },
  }),

  implement(listMyCareIssuesRoute, {
    tags: ["care"],
    handler: async ({ db, principal, input }) => {
      const uid = buyerId(principal);
      const rows = await c(db).select().from(careIssues).where(eq(careIssues.userId, uid)).orderBy(desc(careIssues.createdAt)).limit(input.limit).offset(input.offset);
      return { issues: await issueSummaries(db, rows) };
    },
  }),

  implement(getMyCareIssueRoute, {
    tags: ["care"],
    handler: async ({ db, principal, input }) => buyerIssue(db, await loadIssue(db, input.id, buyerId(principal))),
  }),

  implement(replyMyCareIssueRoute, {
    tags: ["care"],
    handler: async ({ db, principal, input }) => {
      const uid = buyerId(principal);
      const row = await loadIssue(db, input.id, uid);
      const [prior] = await c(db).select({ id: careMessages.id }).from(careMessages).where(and(eq(careMessages.issueId, row.id), eq(careMessages.idempotencyKey, input.idempotencyKey))).limit(1);
      if (prior) return { ...(await buyerIssue(db, row)), replayed: true };
      if (row.status === "resolved") throw new ApiError(409, "issue_resolved", "This issue is resolved. Open a new one if the problem continues");
      assertEvidenceUrls(input.attachments);
      const ins = await c(db)
        .insert(careMessages)
        .values({ issueId: row.id, authorKind: "buyer", authorId: uid, body: input.message, attachments: input.attachments, idempotencyKey: input.idempotencyKey })
        .onConflictDoNothing()
        .returning({ id: careMessages.id });
      if (ins.length) await c(db).update(careIssues).set({ updatedAt: new Date() }).where(eq(careIssues.id, row.id));
      return { ...(await buyerIssue(db, row)), replayed: ins.length === 0 };
    },
    audit: { action: "care.issue.buyer_reply", entityType: "care_issue", entityId: (i) => i.id, skip: (_b, o) => o.replayed },
  }),

  // ---- ops / admin ----
  implement(listOpsCareIssuesRoute, {
    tags: ["care"],
    handler: async ({ db, input }) => {
      const conds: SQL[] = [];
      if (input.status) conds.push(eq(careIssues.status, input.status));
      if (input.category) conds.push(eq(careIssues.category, input.category));
      if (input.userId) conds.push(eq(careIssues.userId, input.userId));
      if (input.orderId) conds.push(eq(careIssues.orderId, input.orderId));
      if (input.assigneeId) conds.push(eq(careIssues.assigneeId, input.assigneeId));
      const rows = await c(db).select().from(careIssues).where(conds.length ? and(...conds) : undefined).orderBy(desc(careIssues.createdAt)).limit(input.limit).offset(input.offset);
      return { issues: await opsSummaries(db, rows) };
    },
  }),

  implement(getOpsCareIssueRoute, { tags: ["care"], handler: async ({ db, input }) => opsIssue(db, await loadIssue(db, input.id)) }),

  implement(triageCareIssueRoute, {
    tags: ["care"],
    handler: async ({ db, input }) => {
      const row = await loadIssue(db, input.id);
      if (row.status === "resolved") throw new ApiError(409, "issue_resolved", "Issue is already resolved");
      if (input.assigneeId) {
        const [s] = await c(db).select({ kind: users.kind }).from(users).where(eq(users.id, input.assigneeId)).limit(1);
        if (!s || s.kind !== "staff") throw new ApiError(422, "invalid_assignee", "Assignee must be a staff user");
      }
      const patch: Partial<typeof careIssues.$inferInsert> = { updatedAt: new Date() };
      if (input.status) patch.status = input.status;
      if (input.category) patch.category = input.category;
      if (input.assigneeId !== undefined) patch.assigneeId = input.assigneeId;
      const [upd] = await c(db).update(careIssues).set(patch).where(eq(careIssues.id, row.id)).returning();
      return opsIssue(db, upd!);
    },
    audit: {
      action: "care.issue.triage",
      entityType: "care_issue",
      entityId: (i) => i.id,
      before: async ({ db, input }) => {
        const r = await loadIssue(db, input.id);
        return { status: r.status, assigneeId: r.assigneeId, category: r.category };
      },
      after: (o) => ({ status: o.status, assigneeId: o.assigneeId, category: o.category }),
    },
  }),

  implement(replyCareIssueRoute, {
    tags: ["care"],
    handler: async ({ db, principal, input }) => {
      const row = await loadIssue(db, input.id);
      assertEvidenceUrls(input.attachments);
      const ins = await c(db)
        .insert(careMessages)
        .values({ issueId: row.id, authorKind: "staff", authorId: staffId(principal), body: input.body, attachments: input.attachments, internal: input.internal, idempotencyKey: input.idempotencyKey })
        .onConflictDoNothing()
        .returning({ id: careMessages.id });
      if (!ins.length) {
        const [prior] = await c(db).select().from(careMessages).where(and(eq(careMessages.issueId, row.id), eq(careMessages.idempotencyKey, input.idempotencyKey))).limit(1);
        if (!prior || prior.body !== input.body || prior.internal !== input.internal || prior.authorKind !== "staff" || prior.authorId !== staffId(principal))
          throw new ApiError(409, "idempotency_conflict", "This idempotency key was already used for a different reply");
      }
      if (ins.length) {
        const patch: Partial<typeof careIssues.$inferInsert> = { updatedAt: new Date() };
        if (row.status === "open" && !input.internal) patch.status = "in_progress";
        if (row.status !== "resolved") await c(db).update(careIssues).set(patch).where(eq(careIssues.id, row.id));
      }
      return { ...(await opsIssue(db, await loadIssue(db, row.id))), replayed: ins.length === 0 };
    },
    audit: { action: "care.issue.reply", entityType: "care_issue", entityId: (i) => i.id, after: (_o, i) => ({ internal: i.internal }), skip: (_b, o) => o.replayed },
  }),

  implement(resolveCareIssueRoute, {
    tags: ["care"],
    handler: async ({ db, principal, input }) => {
      const pool = db as unknown as Db;
      const row = await loadIssue(pool, input.id);
      if (row.status === "resolved") {
        if (row.resolutionKey === input.idempotencyKey) {
          const [rf] = row.refundId ? await pool.select().from(refunds).where(eq(refunds.id, row.refundId)).limit(1) : [];
          return { issue: await opsIssue(pool, row), refund: rf ? { id: rf.id, state: rf.state, amountMinor: num(rf.amountMinor) } : null, replayed: true };
        }
        throw new ApiError(409, "issue_resolved", "Issue is already resolved");
      }
      let refundOut: { id: string; state: "pending" | "succeeded" | "failed"; amountMinor: number } | null = null;
      let refundRow: Awaited<ReturnType<typeof refundPayment>>["refund"] | null = null;
      const isAdmin = principal!.roles.includes("admin");
      if (input.resolution === "refund") {
        if (!input.amountMinor) throw new ApiError(422, "amount_required", "A refund resolution needs amountMinor");
        if (!principal!.scopes.includes("care:refund")) throw new ApiError(403, "forbidden", "Missing scope: care:refund");
        if (!isAdmin) {
          const [o] = await pool.select({ currency: orders.currency }).from(orders).where(eq(orders.id, row.orderId)).limit(1);
          const cap = careRefundCapMinor(o!.currency);
          if (cap === null) throw new ApiError(422, "refund_cap_unconfigured", `No support credit limit is configured for ${o!.currency}; ask an admin`);
          if (input.amountMinor > cap) throw new ApiError(403, "refund_limit_exceeded", `Your role can credit up to ${cap} minor units per order; ask an admin for more`);
        }
      } else if (input.amountMinor !== undefined) {
        throw new ApiError(422, "amount_not_allowed", "amountMinor is only valid for a refund resolution");
      }

      // Claim the issue before any money moves: exactly one resolution (key) can proceed; a different key gets 409.
      const claimed = await pool
        .update(careIssues)
        .set({ resolutionKey: input.idempotencyKey, updatedAt: new Date() })
        .where(and(eq(careIssues.id, row.id), ne(careIssues.status, "resolved"), or(isNull(careIssues.resolutionKey), eq(careIssues.resolutionKey, input.idempotencyKey))))
        .returning({ id: careIssues.id });
      if (claimed.length === 0) throw new ApiError(409, "issue_resolved", "Issue is already resolved or being resolved by someone else");
      const release = () =>
        pool.update(careIssues).set({ resolutionKey: null }).where(and(eq(careIssues.id, row.id), ne(careIssues.status, "resolved"), eq(careIssues.resolutionKey, input.idempotencyKey),
          // Keep the claim while any non-failed refund exists for this issue (e.g. 502 refund_pending: money may be out).
          sql`not exists (select 1 from ${refunds} where ${refunds.careIssueId} = ${row.id} and ${refunds.state} <> 'failed')`));

      try {
        if (input.resolution === "refund") {
          const amount = BigInt(input.amountMinor!);
          // One credit per issue, whichever payment it hit: reuse a non-failed one before ever calling the provider.
          const [existing] = await pool.select().from(refunds).where(and(eq(refunds.careIssueId, row.id), ne(refunds.state, "failed"))).limit(1);
          let out: { refund: typeof existing & object };
          if (existing) {
            if (existing.amountMinor !== amount) throw new ApiError(409, "idempotency_conflict", "This issue already has a credit of a different amount");
            out = { refund: existing };
          } else {
            const pr = await paidAndRefunded(pool, row.orderId);
            const target = pr.find((p) => p.remaining >= amount);
            if (!target) throw new ApiError(409, "refund_exceeds_payment", "Amount exceeds what is left to refund on this order");
            const [{ n } = { n: 0 }] = await pool.select({ n: sql<number>`count(*)::int` }).from(refunds).where(and(eq(refunds.careIssueId, row.id), eq(refunds.state, "failed")));
            out = await refundPayment(pool, getRails(), {
              paymentId: target.payment.id,
              amountMinor: amount,
              // The reason can reach the buyer (PayPal note_to_payer): never put staff notes in it.
              reason: `Care issue ${row.ref}`,
              deliveryId: row.deliveryId ?? undefined,
              idempotencyKey: `care:${row.id}:${n}`,
              careIssueId: row.id,
              actor: principal,
              onCreated: async (tx, refund) => {
                if (!isAdmin) {
                  // Cumulative cap per order, serialised across concurrent issues on the same order.
                  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`care-cap:${row.orderId}`}))`);
                  const cap = careRefundCapMinor(refund.currency);
                  if (cap === null) throw new ApiError(422, "refund_cap_unconfigured", `No support credit limit is configured for ${refund.currency}; ask an admin`);
                  const [s] = await tx
                    .select({ s: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` })
                    .from(refunds)
                    .where(and(eq(refunds.orderId, row.orderId), sql`(${refunds.careIssueId} is not null or ${refunds.proposalId} is not null)`, ne(refunds.state, "failed"), ne(refunds.id, refund.id)));
                  if (BigInt(s!.s) + (await walletCreditedOnOrder(tx as never, row.orderId)) + amount > BigInt(cap)) throw new ApiError(403, "refund_limit_exceeded", `Support credits on this order are capped at ${cap} minor units in total; ask an admin for more`);
                }
                await recordAudit(tx, { actor: principal, action: "payment.refund", entityType: "payment", entityId: target.payment.id, after: toRefundDto(refund) });
              },
            });
          }
          if (out.refund.state === "failed") throw new ApiError(409, "refund_failed", "The refund failed at the payment provider; the issue stays open, retry to try again");
          refundRow = out.refund;
          refundOut = { id: out.refund.id, state: out.refund.state, amountMinor: num(out.refund.amountMinor) };
        }
      } catch (e) {
        await release();
        throw e;
      }
      const now = new Date();
      const done = await pool.transaction(async (tx) => {
        const [upd] = await tx
          .update(careIssues)
          .set({ status: "resolved", resolution: input.resolution, resolutionNote: input.note, resolutionKey: input.idempotencyKey, refundId: refundRow?.id ?? null, resolvedBy: staffId(principal), resolvedAt: now, updatedAt: now })
          .where(and(eq(careIssues.id, row.id), ne(careIssues.status, "resolved"), eq(careIssues.resolutionKey, input.idempotencyKey)))
          .returning();
        if (!upd) throw new ApiError(409, "issue_resolved", "Issue is already resolved");
        if (input.buyerMessage) await tx.insert(careMessages).values({ issueId: row.id, authorKind: "staff", authorId: staffId(principal), body: input.buyerMessage });
        await tx.insert(careMessages).values({ issueId: row.id, authorKind: "staff", authorId: staffId(principal), body: `Resolved: ${input.resolution}. ${input.note}`, internal: true });
        await recordAudit(tx, { actor: principal, action: "care.issue.resolve", entityType: "care_issue", entityId: row.id, before: { status: row.status }, after: { status: "resolved", resolution: input.resolution, refundId: refundRow?.id ?? null, amountMinor: input.amountMinor ?? null } });
        return upd;
      });
      return { issue: await opsIssue(pool, done), refund: refundOut, replayed: false };
    },
    audit: { manual: true, action: "care.issue.resolve", entityType: "care_issue", entityId: (i) => i.id },
  }),

  implement(listCareMacrosRoute, { tags: ["care"], handler: async () => ({ macros: [...CARE_MACROS] }) }),

  implement(listCustomersRoute, {
    tags: ["customers"],
    handler: async ({ db, input }) => {
      const conds: SQL[] = [eq(users.kind, "buyer")];
      if (input.q) {
        const q = `%${input.q.replace(/[%_\\]/g, "\\$&")}%`;
        conds.push(or(ilike(users.email, q), ilike(users.name, q))!);
      }
      const rows = await c(db).select().from(users).where(and(...conds)).orderBy(desc(users.createdAt)).limit(input.limit).offset(input.offset);
      return { customers: rows.map((u) => ({ id: u.id, name: u.name, email: u.email, locale: u.locale, createdAt: u.createdAt.toISOString() })) };
    },
  }),

  implement(getCustomer360Route, {
    tags: ["customers"],
    handler: async ({ db, input }) => {
      const [u] = await c(db).select().from(users).where(and(eq(users.id, input.id), eq(users.kind, "buyer"))).limit(1);
      if (!u) throw new ApiError(404, "not_found", "Customer not found");
      const os = await c(db).select().from(orders).where(and(eq(orders.userId, u.id), ne(orders.state, "draft"))).orderBy(desc(orders.createdAt)).limit(50);
      const agg = await c(db)
        .select({
          cur: orders.currency,
          n: sql<string>`count(*)::text`,
          life: sql<string>`coalesce(sum(${orders.totalMinor}) filter (where ${orders.state} not in ('awaiting_payment','expired','cancelled')), 0)::text`,
        })
        .from(orders)
        .where(and(eq(orders.userId, u.id), ne(orders.state, "draft")))
        .groupBy(orders.currency);
      const rf = await c(db)
        .select({ cur: refunds.currency, s: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` })
        .from(refunds)
        .innerJoin(orders, eq(orders.id, refunds.orderId))
        .where(and(eq(orders.userId, u.id), ne(refunds.state, "failed")))
        .groupBy(refunds.currency);
      const refunded = new Map(rf.map((r) => [r.cur, BigInt(r.s)]));
      const totals = agg
        .map((a) => ({ currency: a.cur, orderCount: Number(a.n), lifetimeMinor: num(BigInt(a.life)), refundedMinor: num(refunded.get(a.cur) ?? 0n) }))
        .sort((a, b) => a.currency.localeCompare(b.currency));
      const rcp = await c(db).select().from(recipients).where(eq(recipients.userId, u.id)).limit(50);
      const issues = await c(db).select().from(careIssues).where(eq(careIssues.userId, u.id)).orderBy(desc(careIssues.createdAt)).limit(50);
      return {
        customer: { id: u.id, name: u.name, email: u.email, locale: u.locale, createdAt: u.createdAt.toISOString() },
        stats: { orderCount: totals.reduce((a, t) => a + t.orderCount, 0), openIssues: issues.filter((i) => i.status !== "resolved").length, totals },
        orders: os.map((o) => ({ id: o.id, ref: o.ref, state: o.state, currency: o.currency, totalMinor: num(o.totalMinor), createdAt: o.createdAt.toISOString() })),
        recipients: rcp.map((r) => ({ id: r.id, name: r.name, countryCode: r.countryCode })),
        issues: await opsSummaries(db, issues),
      };
    },
  }),
];
