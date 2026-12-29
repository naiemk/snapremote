import type { Db } from "@snapremote/db";
import {
  claimGuestOrdersRoute,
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
  accountDeletionRequests, accounts, addresses, analyticsEvents, cartDeliveries, cartItems, carts, careIssues, careMessages, checkoutQuotes,
  cryptoInvoices, deliveries, disputes, fulfillmentAttempts, guestClaimTokens, notificationPreferences, notificationsOutbox, orderItems, orders,
  payments, policyAcceptances, productRequests, proofsOfDelivery, pushSubscriptions, recipients, referralCodes, referrals,
  refunds, reviews, sessions, subscriptions, twoFactors, users, verifications, walletTopups, walletTransactions, wallets,
} from "@snapremote/db";
import { and, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import type { DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { claimGuestOrders } from "../auth/guest.js";
import { ApiError } from "../errors.js";
import { SETTLING_INVOICES } from "../payments/crypto-settle.js";
import { INTENT_TTL_MS } from "../payments/service.js";
import { closePendingReferralsOfReferrer } from "../referrals/service.js";
import { implement, type RouteImpl } from "../registry.js";

/** Orders that still need fulfilment or payment handling: deletion waits until they settle. */
const IN_FLIGHT = ["awaiting_payment", "paid", "in_progress"] as const;
/** Slack past the intent TTL so a top-up completing right at the edge is still seen as pending. */
const TOPUP_MARGIN_MS = 5 * 60 * 1000;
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
  const [t] = await db.select({ n: sql<number>`count(*)::int` }).from(walletTopups).where(and(eq(walletTopups.userId, uid), eq(walletTopups.state, "created"), sql`${walletTopups.createdAt} > now() - ${(INTENT_TTL_MS + TOPUP_MARGIN_MS) / 1000} * interval '1 second'`));
  if (t && t.n > 0) out.push(`${t.n} wallet top-up(s) pending`);
  const [c] = await db.select({ n: sql<number>`count(*)::int` }).from(cryptoInvoices).where(and(eq(cryptoInvoices.userId, uid), SETTLING_INVOICES));
  if (c && c.n > 0) out.push(`${c.n} crypto invoice(s) open or still settling`);
  const [d] = await db.select({ n: sql<number>`count(*)::int` }).from(disputes)
    .innerJoin(orders, eq(orders.id, disputes.orderId))
    .where(and(eq(orders.userId, uid), inArray(disputes.state, ["open", "evidence_submitted"])));
  if (d && d.n > 0) out.push(`${d.n} payment dispute(s) open`);
  return out;
}

const iso = (v: unknown): unknown => (v instanceof Date ? v.toISOString() : typeof v === "bigint" ? v.toString() : v);

/** Explicit allow-list: only the named columns leave the building (never a plain row dump). */
function pick(rows: object[], keys: readonly string[]): Record<string, unknown>[] {
  return (rows as Record<string, unknown>[]).map((r) => {
    const o: Record<string, unknown> = {};
    for (const k of keys) {
      const v = r[k];
      o[k] = v !== null && typeof v === "object" && !(v instanceof Date) ? JSON.parse(JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? x.toString() : x))) : iso(v);
    }
    return o;
  });
}

const COLS = {
  recipients: ["id", "name", "phone", "countryCode", "createdAt", "archivedAt"],
  addresses: ["id", "recipientId", "countryCode", "fields", "lat", "lng", "pinAccuracyM", "confirmedAt", "createdAt", "archivedAt"],
  orders: ["id", "ref", "state", "currency", "subtotalMinor", "deliveryFeeMinor", "discountMinor", "totalMinor", "placedAt", "paidAt", "createdAt"],
  deliveries: ["id", "orderId", "ref", "state", "recipientId", "addressSnapshot", "countryCode", "deliveryDate", "deliveryFeeMinor", "discountMinor", "currency", "giftMessage", "giftCard", "hidePrices", "createdAt"],
  orderItems: ["id", "orderId", "deliveryId", "nameSnapshot", "unit", "qty", "unitPriceMinor", "lineTotalMinor", "currency", "createdAt"],
  wallets: ["id", "currency", "balanceMinor", "promoMinor", "createdAt"],
  walletTransactions: ["id", "walletId", "kind", "amountMinor", "promoPartMinor", "balanceAfterMinor", "orderId", "reason", "createdAt"],
  subscriptions: ["id", "recipientId", "addressId", "cadence", "status", "nextDate", "giftMessage", "pausedAt", "cancelledAt", "createdAt"],
  careIssues: ["id", "ref", "orderId", "deliveryId", "orderItemId", "category", "status", "subject", "resolution", "resolutionNote", "resolvedAt", "createdAt"],
  careMessages: ["id", "issueId", "authorKind", "body", "attachments", "createdAt"],
  reviews: ["id", "orderId", "deliveryId", "rating", "comment", "recipientFeedback", "state", "createdAt"],
  notificationPreferences: ["channel", "event", "enabled", "updatedAt"],
  policyAcceptances: ["kind", "version", "acceptedAt"],
  payments: ["id", "orderId", "rail", "amountMinor", "currency", "capturedAt", "createdAt"],
  refunds: ["id", "paymentId", "orderId", "deliveryId", "rail", "state", "amountMinor", "currency", "reason", "createdAt"],
  walletTopups: ["id", "currency", "amountMinor", "rail", "state", "createdAt"],
  cryptoInvoices: ["id", "currency", "amountMinor", "asset", "network", "address", "assetAmount", "state", "receivedMinor", "creditedMinor", "expiresAt", "createdAt"],
  referralCodes: ["code", "createdAt"],
  referrals: ["id", "referrerId", "referredId", "code", "state", "rewardMinor", "rewardCurrency", "createdAt", "rewardedAt"],
  productRequests: ["id", "kind", "countryCode", "locale", "text", "details", "quantity", "name", "email", "whatsapp", "source", "query", "contact", "status", "createdAt", "resolvedAt"],
  disputes: ["id", "orderId", "paymentId", "currency", "amountMinor", "reason", "state", "openedAt", "resolvedAt", "outcome"],
  pushSubscriptions: ["id", "userAgent", "createdAt"],
  sessions: ["id", "expiresAt", "ipAddress", "userAgent", "createdAt"],
} as const;

/** Request rows that belong to a buyer: linked by user, or filed anonymously with the same email address. */
function ownRequests(uid: string, email: string | undefined) {
  return email ? or(eq(productRequests.userId, uid), sql`lower(${productRequests.email}) = ${email.toLowerCase()}`) : eq(productRequests.userId, uid);
}

async function exportData(db: DbExec, uid: string) {
  const [me] = await db.select({ email: users.email }).from(users).where(eq(users.id, uid)).limit(1);
  const own = await db.select().from(recipients).where(eq(recipients.userId, uid));
  const rids = own.map((r) => r.id);
  const myOrders = await db.select().from(orders).where(eq(orders.userId, uid)).orderBy(desc(orders.createdAt));
  const oids = myOrders.map((o) => o.id);
  const myWallets = await db.select().from(wallets).where(eq(wallets.userId, uid));
  const wids = myWallets.map((w) => w.id);
  const issues = await db.select().from(careIssues).where(eq(careIssues.userId, uid));
  const iids = issues.map((i) => i.id);
  return {
    generatedAt: new Date().toISOString(),
    format: "snapremote-export/1" as const,
    profile: await profile(db, uid),
    recipients: pick(own, COLS.recipients),
    addresses: pick(rids.length ? await db.select().from(addresses).where(inArray(addresses.recipientId, rids)) : [], COLS.addresses),
    orders: pick(myOrders, COLS.orders),
    deliveries: pick(oids.length ? await db.select().from(deliveries).where(inArray(deliveries.orderId, oids)) : [], COLS.deliveries),
    orderItems: pick(oids.length ? await db.select().from(orderItems).where(inArray(orderItems.orderId, oids)) : [], COLS.orderItems),
    wallets: pick(myWallets, COLS.wallets),
    walletTransactions: pick(wids.length ? await db.select().from(walletTransactions).where(inArray(walletTransactions.walletId, wids)) : [], COLS.walletTransactions),
    subscriptions: pick(await db.select().from(subscriptions).where(eq(subscriptions.userId, uid)), COLS.subscriptions),
    careIssues: pick(issues, COLS.careIssues),
    careMessages: pick(iids.length ? await db.select().from(careMessages).where(and(inArray(careMessages.issueId, iids), eq(careMessages.internal, false))) : [], COLS.careMessages),
    reviews: pick(await db.select().from(reviews).where(eq(reviews.userId, uid)), COLS.reviews),
    notificationPreferences: pick(await db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, uid)), COLS.notificationPreferences),
    policyAcceptances: pick(await db.select().from(policyAcceptances).where(eq(policyAcceptances.userId, uid)), COLS.policyAcceptances),
    payments: pick(oids.length ? await db.select().from(payments).where(inArray(payments.orderId, oids)) : [], COLS.payments),
    refunds: pick(oids.length ? await db.select().from(refunds).where(inArray(refunds.orderId, oids)) : [], COLS.refunds),
    walletTopups: pick(await db.select().from(walletTopups).where(eq(walletTopups.userId, uid)), COLS.walletTopups),
    cryptoInvoices: pick(await db.select().from(cryptoInvoices).where(eq(cryptoInvoices.userId, uid)), COLS.cryptoInvoices),
    referralCodes: pick(await db.select().from(referralCodes).where(eq(referralCodes.userId, uid)), COLS.referralCodes),
    referrals: pick(await db.select().from(referrals).where(or(eq(referrals.referrerId, uid), eq(referrals.referredId, uid))), COLS.referrals),
    productRequests: pick(await db.select().from(productRequests).where(ownRequests(uid, me?.email)), COLS.productRequests),
    disputes: pick(oids.length ? await db.select().from(disputes).where(inArray(disputes.orderId, oids)) : [], COLS.disputes),
    pushSubscriptions: pick(await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, uid)), COLS.pushSubscriptions),
    sessions: pick(await db.select().from(sessions).where(eq(sessions.userId, uid)), COLS.sessions),
    deletionRequests: (await db.select().from(accountDeletionRequests).where(eq(accountDeletionRequests.userId, uid))).map(toRequest),
  };
}

/**
 * Erases the buyer's personal data in place. The users row and every order, payment, ledger and wallet row stay
 * (they are append-only or immutable) but no longer identify anyone.
 */
export async function anonymise(db: DbExec, uid: string): Promise<void> {
  const now = new Date();
  const [u] = await db.select({ email: users.email, phone: users.phone }).from(users).where(eq(users.id, uid)).limit(1);
  if (u) {
    // Better Auth stores one-time codes under `${type}-otp-${email}`.
    await db.delete(verifications).where(sql`right(${verifications.identifier}, length(${"-otp-" + u.email.toLowerCase()})) = ${"-otp-" + u.email.toLowerCase()}`);
    // Queued or sent messages to this person: cancel what is pending and blank the address and body.
    const addrs = [u.email, ...(u.phone ? [u.phone] : [])].map((a) => a.toLowerCase());
    await db.update(notificationsOutbox).set({
      toAddress: REDACTED, payload: {}, lastError: "account erased",
      status: sql`case when ${notificationsOutbox.status} = 'pending' then 'failed'::outbox_status else ${notificationsOutbox.status} end`,
    }).where(sql`lower(${notificationsOutbox.toAddress}) in (${sql.join(addrs.map((a) => sql`${a}`), sql`, `)})`);
  }
  await closePendingReferralsOfReferrer(db, uid);
  await db.update(users).set({
    email: `deleted-${uid}@anonymised.invalid`, name: null, phone: null, image: null, locale: "en", emailVerified: false,
    twoFactorEnabled: false, marketingConsent: false, archivedAt: now, anonymisedAt: now, updatedAt: now,
  }).where(eq(users.id, uid));
  // Sign the account out everywhere and remove every credential.
  await db.update(analyticsEvents).set({ userId: null }).where(eq(analyticsEvents.userId, uid));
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
  await db.delete(guestClaimTokens).where(eq(guestClaimTokens.guestUserId, uid));
  if (oids.length) {
    // Guest checkout: receipt addresses are personal data too. Redact queued/sent mail to them, then null the column.
    const receipts = (await db.select({ e: orders.receiptEmail }).from(orders).where(and(inArray(orders.id, oids), isNotNull(orders.receiptEmail)))).map((r) => r.e!.toLowerCase());
    if (receipts.length) {
      const list = sql.join([...new Set(receipts)].map((a) => sql`${a}`), sql`, `);
      await db.update(notificationsOutbox).set({
        toAddress: REDACTED, payload: {}, lastError: "account erased",
        status: sql`case when ${notificationsOutbox.status} = 'pending' then 'failed'::outbox_status else ${notificationsOutbox.status} end`,
      }).where(sql`lower(${notificationsOutbox.toAddress}) in (${list})`);
    await db.update(orders).set({ receiptEmail: null }).where(inArray(orders.id, oids));
    }
    await db.update(deliveries).set({ addressSnapshot: { redacted: true }, giftMessage: null, giftCard: null, updatedAt: now }).where(inArray(deliveries.orderId, oids));
    const dids = (await db.select({ id: deliveries.id }).from(deliveries).where(inArray(deliveries.orderId, oids))).map((d) => d.id);
    if (dids.length) {
      await db.update(fulfillmentAttempts).set({ messageText: REDACTED }).where(inArray(fulfillmentAttempts.deliveryId, dids));
      await db.update(proofsOfDelivery).set({ recipientName: null }).where(inArray(proofsOfDelivery.deliveryId, dids));
    }
  }
  const cids = (await db.select({ id: carts.id }).from(carts).where(eq(carts.userId, uid))).map((c) => c.id);
  if (cids.length) {
    const cdids = (await db.select({ id: cartDeliveries.id }).from(cartDeliveries).where(inArray(cartDeliveries.cartId, cids))).map((c) => c.id);
    await db.update(cartDeliveries).set({ giftMessage: null, giftCard: null }).where(inArray(cartDeliveries.cartId, cids));
    if (cdids.length) await db.update(cartItems).set({ note: null }).where(inArray(cartItems.cartDeliveryId, cdids));
  }
  await db.update(checkoutQuotes).set({ snapshot: { redacted: true } }).where(eq(checkoutQuotes.userId, uid));
  await db.update(subscriptions).set({ status: "cancelled", giftMessage: null, updatedAt: now }).where(eq(subscriptions.userId, uid));
  await db.update(reviews).set({ comment: null, recipientFeedback: null }).where(eq(reviews.userId, uid));
  const iids = (await db.select({ id: careIssues.id }).from(careIssues).where(eq(careIssues.userId, uid))).map((c) => c.id);
  if (iids.length) await db.update(careMessages).set({ body: REDACTED }).where(and(inArray(careMessages.issueId, iids), eq(careMessages.authorKind, "buyer")));
  await db.update(careIssues).set({ subject: REDACTED, resolutionNote: null, updatedAt: now }).where(eq(careIssues.userId, uid));
  // Also anonymous rows filed with the buyer's address (the original email was captured above, before the users row was rewritten).
  const mine = ownRequests(uid, u?.email);
  // Contact text first: the email match no longer holds once the address is nulled.
  await db.update(productRequests).set({ details: null }).where(and(mine, eq(productRequests.kind, "contact")));
  await db.update(productRequests).set({ contact: null, name: null, email: null, whatsapp: null, query: null }).where(mine);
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
      // The audit log is append-only: record which fields changed, never their values.
      before: async () => null,
      after: (_o, input) => ({ changedFields: Object.keys(input).filter((k) => (input as Record<string, unknown>)[k] !== undefined).sort() }),
    },
  }),

  implement(exportAccountRoute, {
    tags: ["account"],
    handler: async ({ db, principal }) => exportData(db, buyerId(principal)),
  }),

  implement(claimGuestOrdersRoute, {
    tags: ["account"],
    handler: async ({ db, principal, input }) => claimGuestOrders(db as unknown as Db, { id: buyerId(principal) }, input.token),
    // claimGuestOrders writes its own audit row in the moving transaction.
    audit: { manual: true, action: "auth.guest_orders_claim", entityType: "user", entityId: () => null },
  }),

  implement(requestAccountDeletionRoute, {
    tags: ["account"],
    handler: async ({ db, principal, input }) => {
      const uid = buyerId(principal);
      if (input.confirmEmail.trim().toLowerCase() !== (principal!.email ?? "").toLowerCase()) {
        throw new ApiError(400, "confirmation_mismatch", "Type your account email to confirm deletion");
      }
      await db.select({ id: users.id }).from(users).where(eq(users.id, uid)).for("update");
      const [open] = await db.select().from(accountDeletionRequests).where(and(eq(accountDeletionRequests.userId, uid), eq(accountDeletionRequests.status, "pending"))).limit(1);
      if (open) return toRequest(open);
      const blockers = await deletionBlockers(db, uid);
      if (blockers.length) throw new ApiError(409, "deletion_blocked", `Account cannot be deleted yet: ${blockers.join("; ")}`);
      const [row] = await db.insert(accountDeletionRequests).values({ userId: uid }).onConflictDoNothing().returning();
      if (row) return toRequest(row);
      const [again] = await db.select().from(accountDeletionRequests).where(and(eq(accountDeletionRequests.userId, uid), eq(accountDeletionRequests.status, "pending"))).limit(1);
      return toRequest(again!);
    },
    audit: {
      action: "account.deletion_requested",
      entityType: "account_deletion_request",
      entityId: (_i, o) => o.id,
      before: async ({ db, principal }) => {
        await db.select({ id: users.id }).from(users).where(eq(users.id, buyerId(principal))).for("update");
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
        // Serialise with order, wallet and top-up writers (they take FOR SHARE on this row) before the blocker check.
        await db.select({ id: users.id }).from(users).where(eq(users.id, req.userId)).for("update");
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
        const [r] = await db.select().from(accountDeletionRequests).where(eq(accountDeletionRequests.id, input.id)).for("update").limit(1);
        return r ? toRequest(r) : null;
      },
      skip: (before) => (before as { status?: string } | null)?.status !== "pending",
    },
  }),
];
