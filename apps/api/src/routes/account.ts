import {
  exportAccountRoute,
  getAccountRoute,
  listAccountDeletionsRoute,
  processAccountDeletionRoute,
  requestAccountDeletionRoute,
  updateAccountRoute,
  type AccountProfile,
  type DeletionRequestDto,
} from "@snapremote/schemas";
import {
  accountDeletionRequests, accounts, addresses, careIssues, deliveries, notificationPreferences, orderItems, orders,
  policyAcceptances, productRequests, pushSubscriptions, recipients, reviews, sessions, subscriptions, twoFactors, users,
  verifications, walletTransactions, wallets,
} from "@snapremote/db";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { implement, type RouteImpl } from "../registry.js";

/** Orders that still need fulfilment or payment handling: deletion waits until they settle. */
const IN_FLIGHT = ["awaiting_payment", "paid", "in_progress"] as const;
const REDACTED = "[erased]";

type ReqRow = typeof accountDeletionRequests.$inferSelect;
const toRequest = (r: ReqRow): DeletionRequestDto => ({
  id: r.id,
  userId: r.userId,
  status: r.status as DeletionRequestDto["status"],
  requestedAt: r.requestedAt.toISOString(),
  processedAt: r.processedAt ? r.processedAt.toISOString() : null,
  note: r.note,
});

function buyerId(p: Principal | null): string {
  if (!p || p.type !== "user") throw new ApiError(403, "forbidden", "Only buyer accounts have a personal account");
  return p.id;
}

async function profile(db: DbExec, uid: string): Promise<AccountProfile> {
  const [u] = await db.select().from(users).where(eq(users.id, uid)).limit(1);
  if (!u) throw new ApiError(404, "not_found", "Account not found");
  const [open] = await db.select().from(accountDeletionRequests).where(and(eq(accountDeletionRequests.userId, uid), eq(accountDeletionRequests.status, "pending"))).limit(1);
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    locale: u.locale as AccountProfile["locale"],
    phone: u.phone,
    marketingConsent: u.marketingConsent,
    createdAt: u.createdAt.toISOString(),
    deletionRequest: open ? toRequest(open) : null,
  };
}

/** Why an account cannot be erased right now (empty when it can). */
async function deletionBlockers(db: DbExec, uid: string): Promise<string[]> {
  const out: string[] = [];
  const [o] = await db.select({ n: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.userId, uid), inArray(orders.state, [...IN_FLIGHT])));
  if (o && o.n > 0) out.push(`${o.n} order(s) in progress`);
  const [w] = await db.select({ n: sql<number>`count(*)::int` }).from(wallets).where(and(eq(wallets.userId, uid), sql`${wallets.balanceMinor} > 0`));
  if (w && w.n > 0) out.push("wallet balance remaining (spend or refund it first)");
  return out;
}

/** Plain JSON: bigint to string, dates to ISO, secrets dropped. */
function plain(rows: object[], omit: string[] = []): Record<string, unknown>[] {
  const json = JSON.parse(JSON.stringify(rows, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v))) as Record<string, unknown>[];
  for (const r of json) for (const k of omit) delete r[k];
  return json;
}

async function exportData(db: DbExec, uid: string) {
  const own = (await db.select().from(recipients).where(eq(recipients.userId, uid)));
  const rids = own.map((r) => r.id);
  const myOrders = await db.select().from(orders).where(eq(orders.userId, uid)).orderBy(desc(orders.createdAt));
  const oids = myOrders.map((o) => o.id);
  const myWallets = await db.select().from(wallets).where(eq(wallets.userId, uid));
  const wids = myWallets.map((w) => w.id);
  return {
    generatedAt: new Date().toISOString(),
    format: "snapremote-export/1" as const,
    profile: await profile(db, uid),
    recipients: plain(own),
    addresses: plain(rids.length ? await db.select().from(addresses).where(inArray(addresses.recipientId, rids)) : [], ["confirmTokenHash", "confirmTokenExpiresAt"]),
    orders: plain(myOrders),
    deliveries: plain(oids.length ? await db.select().from(deliveries).where(inArray(deliveries.orderId, oids)) : [], ["trackingTokenHash"]),
    orderItems: plain(oids.length ? await db.select().from(orderItems).where(inArray(orderItems.orderId, oids)) : []),
    wallets: plain(myWallets),
    walletTransactions: plain(wids.length ? await db.select().from(walletTransactions).where(inArray(walletTransactions.walletId, wids)) : []),
    subscriptions: plain(await db.select().from(subscriptions).where(eq(subscriptions.userId, uid))),
    careIssues: plain(await db.select().from(careIssues).where(eq(careIssues.userId, uid)), ["resolutionKey", "idempotencyKey"]),
    reviews: plain(await db.select().from(reviews).where(eq(reviews.userId, uid)), ["idempotencyKey"]),
    notificationPreferences: plain(await db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, uid))),
    policyAcceptances: plain(await db.select().from(policyAcceptances).where(eq(policyAcceptances.userId, uid))),
    deletionRequests: (await db.select().from(accountDeletionRequests).where(eq(accountDeletionRequests.userId, uid))).map(toRequest),
  };
}

/**
 * Erases the buyer's personal data in place. The users row and every order, payment, ledger and wallet row stay
 * (they are append-only or immutable) but no longer identify anyone.
 */
async function anonymise(db: DbExec, uid: string): Promise<void> {
  const now = new Date();
  const [u] = await db.select({ email: users.email }).from(users).where(eq(users.id, uid)).limit(1);
  if (u) await db.delete(verifications).where(eq(verifications.identifier, u.email));
  await db.update(users).set({
    email: `deleted-${uid}@anonymised.invalid`, name: null, phone: null, image: null, locale: "en", emailVerified: false,
    twoFactorEnabled: false, marketingConsent: false, archivedAt: now, anonymisedAt: now, updatedAt: now,
  }).where(eq(users.id, uid));
  // Sign the account out everywhere and remove every credential.
  await db.delete(sessions).where(eq(sessions.userId, uid));
  await db.delete(accounts).where(eq(accounts.userId, uid));
  await db.delete(twoFactors).where(eq(twoFactors.userId, uid));
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, uid));
  await db.delete(notificationPreferences).where(eq(notificationPreferences.userId, uid));

  const rids = (await db.select({ id: recipients.id }).from(recipients).where(eq(recipients.userId, uid))).map((r) => r.id);
  if (rids.length) {
    await db.update(recipients).set({ name: REDACTED, phone: null, archivedAt: now, updatedAt: now }).where(inArray(recipients.id, rids));
    await db.update(addresses).set({
      fields: {}, lat: null, lng: null, pinAccuracyM: null, confirmedAt: null, confirmTokenHash: null, confirmTokenExpiresAt: null, archivedAt: now, updatedAt: now,
    }).where(inArray(addresses.recipientId, rids));
  }
  const oids = (await db.select({ id: orders.id }).from(orders).where(eq(orders.userId, uid))).map((o) => o.id);
  if (oids.length) {
    await db.update(deliveries).set({ addressSnapshot: { redacted: true }, giftMessage: null, updatedAt: now }).where(inArray(deliveries.orderId, oids));
  }
  await db.update(subscriptions).set({ status: "cancelled", giftMessage: null, updatedAt: now }).where(eq(subscriptions.userId, uid));
  await db.update(reviews).set({ comment: null, recipientFeedback: null }).where(eq(reviews.userId, uid));
  await db.update(careIssues).set({ subject: REDACTED, resolutionNote: null, updatedAt: now }).where(eq(careIssues.userId, uid));
  await db.update(productRequests).set({ contact: null }).where(eq(productRequests.userId, uid));
}

export const accountRoutes: RouteImpl[] = [
  implement(getAccountRoute, { tags: ["account"], handler: async ({ db, principal }) => profile(db, buyerId(principal)) }),

  implement(updateAccountRoute, {
    tags: ["account"],
    handler: async ({ db, principal, input }) => {
      const uid = buyerId(principal);
      await db.update(users).set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.locale !== undefined ? { locale: input.locale } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.marketingConsent !== undefined ? { marketingConsent: input.marketingConsent } : {}),
        updatedAt: new Date(),
      }).where(eq(users.id, uid));
      return profile(db, uid);
    },
    audit: {
      action: "account.update",
      entityType: "user",
      entityId: (_i, o) => o.id,
      before: async ({ db, principal }) => profile(db, buyerId(principal)),
    },
  }),

  implement(exportAccountRoute, {
    tags: ["account"],
    handler: async ({ db, principal }) => exportData(db, buyerId(principal)),
  }),

  implement(requestAccountDeletionRoute, {
    tags: ["account"],
    handler: async ({ db, principal, input }) => {
      const uid = buyerId(principal);
      if (input.confirmEmail.trim().toLowerCase() !== (principal!.email ?? "").toLowerCase()) {
        throw new ApiError(400, "confirmation_mismatch", "Type your account email to confirm deletion");
      }
      const [open] = await db.select().from(accountDeletionRequests).where(and(eq(accountDeletionRequests.userId, uid), eq(accountDeletionRequests.status, "pending"))).limit(1);
      if (open) return toRequest(open);
      const blockers = await deletionBlockers(db, uid);
      if (blockers.length) throw new ApiError(409, "deletion_blocked", `Account cannot be deleted yet: ${blockers.join("; ")}`);
      const [row] = await db.insert(accountDeletionRequests).values({ userId: uid }).returning();
      return toRequest(row!);
    },
    audit: {
      action: "account.deletion_requested",
      entityType: "account_deletion_request",
      entityId: (_i, o) => o.id,
      before: async ({ db, principal }) => {
        const [open] = await db.select().from(accountDeletionRequests).where(and(eq(accountDeletionRequests.userId, buyerId(principal)), eq(accountDeletionRequests.status, "pending"))).limit(1);
        return open ? toRequest(open) : null;
      },
      // An existing pending request means this call was a repeat: no second audit row.
      skip: (before) => before !== null,
    },
  }),

  implement(listAccountDeletionsRoute, {
    tags: ["account"],
    handler: async ({ db, input }) => {
      const rows = await db.select().from(accountDeletionRequests)
        .where(input.status ? eq(accountDeletionRequests.status, input.status) : undefined)
        .orderBy(desc(accountDeletionRequests.requestedAt)).limit(200);
      return { requests: rows.map(toRequest) };
    },
  }),

  implement(processAccountDeletionRoute, {
    tags: ["account"],
    handler: async ({ db, input, principal }) => {
      const [req] = await db.select().from(accountDeletionRequests).where(eq(accountDeletionRequests.id, input.id)).for("update").limit(1);
      if (!req) throw new ApiError(404, "not_found", "Deletion request not found");
      if (req.status !== "pending") return toRequest(req); // idempotent: already decided
      if (input.decision === "erase") {
        const blockers = await deletionBlockers(db, req.userId);
        if (blockers.length) throw new ApiError(409, "deletion_blocked", `Account cannot be erased yet: ${blockers.join("; ")}`);
        await anonymise(db, req.userId);
      }
      const [row] = await db.update(accountDeletionRequests).set({
        status: input.decision === "erase" ? "processed" : "rejected",
        processedAt: new Date(),
        processedBy: principal && principal.type !== "token" ? principal.id : null,
        note: input.note ?? null,
      }).where(eq(accountDeletionRequests.id, req.id)).returning();
      return toRequest(row!);
    },
    audit: {
      action: "account.deletion_decided",
      entityType: "account_deletion_request",
      entityId: (i) => i.id,
      before: async ({ db, input }) => {
        const [r] = await db.select().from(accountDeletionRequests).where(eq(accountDeletionRequests.id, input.id)).limit(1);
        return r ? toRequest(r) : null;
      },
      skip: (before) => (before as { status?: string } | null)?.status !== "pending",
    },
  }),
];
