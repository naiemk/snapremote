import { careIssues, carts, checkoutQuotes, deliveries, orders, policyAcceptances, productRequests, recipients, users, type Db } from "@snapremote/db";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { recordAudit } from "../audit.js";

/**
 * Guest checkout: buyer-owned tables that move from a guest (anonymous) user to the real account when they sign in.
 * Not moved, on purpose: wallets, wallet_transactions, referral rows, subscriptions, reviews, notification prefs and push
 * subscriptions (a guest cannot create any of them: the API answers 403 account_required), and every ledger / journal row
 * (those reference payments and orders, never users, so reassigning an order's owner never touches an append-only table).
 */
const MOVED = [
  ["recipients", recipients, recipients.userId],
  ["checkout_quotes", checkoutQuotes, checkoutQuotes.userId],
  ["orders", orders, orders.userId],
  ["care_issues", careIssues, careIssues.userId],
  ["product_requests", productRequests, productRequests.userId],
] as const;

const actorOf = (id: string) => ({ type: "user" as const, id, email: null, roles: [], scopes: [] });

/** Same browser: the guest signed in (OTP or Google) while holding the guest session. Everything they own joins the new account. */
export async function linkGuestAccount(db: Db, anonymousUserId: string, newUser: { id: string }): Promise<void> {
  if (anonymousUserId === newUser.id) return;
  await db.transaction(async (tx) => {
    const [target] = await tx.select({ kind: users.kind, isAnonymous: users.isAnonymous, archivedAt: users.archivedAt }).from(users).where(eq(users.id, newUser.id)).limit(1);
    const [from] = await tx.select({ isAnonymous: users.isAnonymous }).from(users).where(eq(users.id, anonymousUserId)).limit(1);
    // Only a guest moves, and only into a live buyer account (never staff, never another guest).
    if (!target || target.kind !== "buyer" || target.isAnonymous || target.archivedAt || !from?.isAnonymous) return;
    const moved: Record<string, number> = {};
    for (const [name, table, col] of MOVED) {
      const rows = await tx.update(table).set({ userId: newUser.id } as never).where(eq(col, anonymousUserId)).returning({ id: table.id });
      moved[name] = rows.length;
    }
    // The guest's open cart is what they were just checking out: it wins over a stale open cart on the account.
    const guestOpen = await tx.select({ id: carts.id }).from(carts).where(and(eq(carts.userId, anonymousUserId), eq(carts.status, "open")));
    if (guestOpen.length) await tx.update(carts).set({ status: "abandoned", updatedAt: new Date() }).where(and(eq(carts.userId, newUser.id), eq(carts.status, "open")));
    moved.carts = (await tx.update(carts).set({ userId: newUser.id }).where(eq(carts.userId, anonymousUserId)).returning({ id: carts.id })).length;
    // Policy acceptances are unique per (user, kind, version): move only those the account does not have yet.
    const pa = await tx
      .update(policyAcceptances)
      .set({ userId: newUser.id })
      .where(and(eq(policyAcceptances.userId, anonymousUserId), sql`not exists (select 1 from ${policyAcceptances} p2 where p2.user_id = ${newUser.id} and p2.kind = ${policyAcceptances.kind} and p2.version = ${policyAcceptances.version})`))
      .returning({ id: policyAcceptances.id });
    moved.policy_acceptances = pa.length;
    await recordAudit(tx, { actor: actorOf(newUser.id), action: "auth.guest_link", entityType: "user", entityId: newUser.id, after: { from: anonymousUserId, moved } });
  });
}

/**
 * Other device: a real buyer signed in with a VERIFIED email. Orders owned by a guest user whose receipt email is that address
 * are theirs: reassign them with their recipients. Never for staff, never from a non-guest owner.
 */
export async function claimGuestOrders(db: Db, user: { id: string }): Promise<number> {
  return db.transaction(async (tx) => {
    const [u] = await tx.select({ email: users.email, kind: users.kind, isAnonymous: users.isAnonymous, verified: users.emailVerified, archivedAt: users.archivedAt }).from(users).where(eq(users.id, user.id)).limit(1);
    if (!u || u.kind !== "buyer" || u.isAnonymous || !u.verified || u.archivedAt) return 0;
    const email = u.email.toLowerCase();
    const guestIds = sql`(select ${users.id} from ${users} where ${users.isAnonymous} = true and ${users.kind} = 'buyer')`;
    const claimed = await tx
      .update(orders)
      .set({ userId: user.id, updatedAt: new Date() })
      .where(and(isNotNull(orders.receiptEmail), eq(orders.receiptEmail, email), sql`${orders.userId} in ${guestIds}`))
      .returning({ id: orders.id, userId: orders.userId });
    if (!claimed.length) return 0;
    const orderIds = claimed.map((o) => o.id);
    const recipientIds = (await tx.select({ id: deliveries.recipientId }).from(deliveries).where(inArray(deliveries.orderId, orderIds))).map((d) => d.id).filter((x): x is string => Boolean(x));
    if (recipientIds.length) await tx.update(recipients).set({ userId: user.id }).where(and(inArray(recipients.id, recipientIds), sql`${recipients.userId} in ${guestIds}`));
    await recordAudit(tx, { actor: actorOf(user.id), action: "auth.guest_orders_claim", entityType: "user", entityId: user.id, after: { orderIds, count: orderIds.length } });
    return orderIds.length;
  });
}
