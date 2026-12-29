import {
  captureWalletTopupRoute,
  getCustomerWalletRoute,
  getWalletRoute,
  issueWalletCreditRoute,
  listWalletTransactionsRoute,
  payOrderWithWalletRoute,
  startWalletTopupRoute,
  type WalletDto,
  type WalletTransactionDto,
} from "@snapremote/schemas";
import { careIssues, refunds, type Db } from "@snapremote/db";
import { and, eq, isNotNull, ne, or, sql } from "drizzle-orm";
import { recordAudit } from "../audit.js";
import { ApiError } from "../errors.js";
import type { Principal } from "../auth/principal.js";
import { getRails } from "../payments/rails.js";
import { implement, type RouteImpl } from "../registry.js";
import { careRefundCapMinor } from "./care.js";
import { num } from "./payments.js";
import { emitPaidEvent } from "../payments/service.js";
import { getWallets, issueWalletCredit, listWalletTransactions, nextPromoExpiry, payOrderFromWallet } from "../wallet/service.js";
import { resolveRail } from "../payments/rails.js";
import { captureTopup, startTopup, type TopupRow } from "../wallet/topup.js";
import type { WalletRow, WalletTxRow } from "../wallet/core.js";

function userId(p: Principal | null): string {
  if (!p || p.type !== "user") throw new ApiError(403, "forbidden", "Only buyer accounts have a wallet");
  return p.id;
}

async function walletDto(db: Db, w: WalletRow): Promise<WalletDto> {
  const next = w.promoMinor > 0n ? await nextPromoExpiry(db, w.id) : null;
  return {
    id: w.id,
    currency: w.currency as WalletDto["currency"],
    balanceMinor: num(w.balanceMinor),
    promoMinor: num(w.promoMinor),
    nextExpiry: next ? { amountMinor: num(next.amountMinor), expiresAt: next.expiresAt.toISOString() } : null,
  };
}

const txDto = (t: WalletTxRow, currency: string): WalletTransactionDto => ({
  id: t.id,
  currency: currency as WalletTransactionDto["currency"],
  kind: t.kind as WalletTransactionDto["kind"],
  amountMinor: num(t.amountMinor),
  promoPartMinor: num(t.promoPartMinor),
  balanceAfterMinor: num(t.balanceAfterMinor),
  orderId: t.orderId,
  reason: t.reason,
  createdAt: t.createdAt.toISOString(),
});

const topupDto = (t: TopupRow) => ({
  id: t.id,
  rail: t.rail as "fake" | "paypal" | "crypto" | "wallet",
  state: t.state as "created" | "credited" | "failed",
  amountMinor: num(t.amountMinor),
  currency: t.currency as WalletDto["currency"],
  createdAt: t.createdAt.toISOString(),
});

/** Refunds by care/proposals on the order: they share the per-order cap with wallet credits. */
export async function careRefundsOnOrder(db: Pick<Db, "select">, orderId: string): Promise<bigint> {
  const [s] = await db
    .select({ s: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` })
    .from(refunds)
    .where(and(eq(refunds.orderId, orderId), or(isNotNull(refunds.careIssueId), isNotNull(refunds.proposalId)), ne(refunds.state, "failed")));
  return BigInt(s!.s);
}

export const walletRouteImpls: RouteImpl[] = [
  implement(getWalletRoute, {
    tags: ["wallet"],
    handler: async ({ db, principal }) => {
      const ws = await getWallets(db as unknown as Db, userId(principal));
      return { wallets: await Promise.all(ws.map((w) => walletDto(db as unknown as Db, w))) };
    },
  }),

  implement(listWalletTransactionsRoute, {
    tags: ["wallet"],
    handler: async ({ db, principal, input }) => {
      const rows = await listWalletTransactions(db as unknown as Db, userId(principal), input);
      return { transactions: rows.map((r) => txDto(r, r.currency)) };
    },
  }),

  implement(startWalletTopupRoute, {
    tags: ["wallet"],
    handler: async ({ db, principal, input }) => {
      const rails = getRails();
      if (input.rail && !rails.has(input.rail)) throw new ApiError(409, "rail_unavailable", `Payment method ${input.rail} is not available yet`);
      const out = await startTopup(db as unknown as Db, rails, { userId: userId(principal), amountMinor: BigInt(input.amountMinor), currency: input.currency, rail: resolveRail(rails, input.rail, principal!.email), idempotencyKey: input.idempotencyKey });
      await recordAudit(db, { actor: principal, action: "wallet.topup_start", entityType: "wallet_topup", entityId: out.topup.id, after: { amountMinor: input.amountMinor, currency: input.currency, rail: input.rail ?? null } });
      return { topup: topupDto(out.topup), approvalUrl: out.approvalUrl };
    },
    audit: { action: "wallet.topup_start", entityType: "wallet_topup", entityId: () => null, manual: true }, // the handler writes the row after the provider call
  }),

  implement(captureWalletTopupRoute, {
    tags: ["wallet"],
    handler: async ({ db, principal, input }) => {
      const out = await captureTopup(db as unknown as Db, getRails(), { topupId: input.id, userId: userId(principal) });
      await recordAudit(db, { actor: principal, action: "wallet.topup_capture", entityType: "wallet_topup", entityId: input.id, after: { pending: out.pending, state: out.topup.state } });
      return { topup: topupDto(out.topup), pending: out.pending };
    },
    audit: { action: "wallet.topup_capture", entityType: "wallet_topup", entityId: () => null, manual: true }, // the handler writes the row after the provider call
  }),

  implement(payOrderWithWalletRoute, {
    tags: ["wallet", "orders"],
    handler: async ({ db, principal, input, afterCommit }) => {
      const r = await payOrderFromWallet(db as unknown as Db, { userId: userId(principal), orderId: input.id, amountMinor: input.amountMinor === undefined ? undefined : BigInt(input.amountMinor), idempotencyKey: input.idempotencyKey });
      afterCommit(async (pool) => emitPaidEvent(pool, r));
      return { orderId: r.orderId, orderState: r.orderState, paidMinor: num(r.paidMinor), remainingMinor: num(r.remainingMinor), walletBalanceMinor: num(r.walletBalanceMinor), replayed: r.replayed };
    },
    audit: { action: "wallet.pay_order", entityType: "order", entityId: (i) => i.id, after: (o) => ({ paidMinor: o.paidMinor, remainingMinor: o.remainingMinor, orderState: o.orderState, replayed: o.replayed }) },
  }),

  implement(issueWalletCreditRoute, {
    tags: ["wallet", "ops"],
    handler: async ({ db, principal, input }) => {
      const p = principal!;
      const isAdmin = p.roles.includes("admin");
      if (input.kind === "promo" && !isAdmin) throw new ApiError(403, "forbidden", "Only admins can issue promotional credit");
      let capMinor: bigint | null = null;
      if (!isAdmin) {
        const cap = careRefundCapMinor(input.currency);
        if (cap === null) throw new ApiError(422, "refund_cap_unconfigured", `No support credit limit is configured for ${input.currency}; ask an admin`);
        capMinor = BigInt(cap);
      }
      if (input.careIssueId) {
        if (!input.orderId) throw new ApiError(400, "invalid_care_issue", "A care issue can only be linked together with its order");
        const [ci] = await (db as unknown as Db).select({ id: careIssues.id }).from(careIssues).where(and(eq(careIssues.id, input.careIssueId), eq(careIssues.orderId, input.orderId), eq(careIssues.userId, input.userId))).limit(1);
        if (!ci) throw new ApiError(400, "invalid_care_issue", "Care issue does not belong to this order and customer");
      }
      const out = await issueWalletCredit(db as unknown as Db, {
        userId: input.userId,
        currency: input.currency,
        amountMinor: BigInt(input.amountMinor),
        reason: input.reason,
        kind: input.kind,
        idempotencyKey: input.idempotencyKey,
        orderId: input.orderId,
        careIssueId: input.careIssueId,
        expiresAt: input.expiresAt ? new Date(input.expiresAt) : undefined,
        actor: p,
        capMinor,
        refundsOnOrder: (tx, orderId) => careRefundsOnOrder(tx as unknown as Db, orderId),
      });
      return { transaction: txDto(out.transaction, input.currency), balanceMinor: num(out.wallet.balanceMinor), replayed: out.replayed };
    },
    audit: { manual: true, action: "wallet.credit", entityType: "wallet", entityId: () => null }, // the audit row is written inside the credit's own transaction
  }),

  implement(getCustomerWalletRoute, {
    tags: ["wallet", "ops"],
    handler: async ({ db, input }) => {
      const d = db as unknown as Db;
      const ws = await getWallets(d, input.userId);
      const txs = await listWalletTransactions(d, input.userId, { limit: input.limit, offset: input.offset });
      return { wallets: await Promise.all(ws.map((w) => walletDto(d, w))), transactions: txs.map((r) => txDto(r, r.currency)) };
    },
  }),
];
