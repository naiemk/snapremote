import { createHash, randomBytes } from "node:crypto";
import { careIssues, carts, checkoutQuotes, deliveries, guestClaimTokens, orders, policyAcceptances, productRequests, recipients, users, type Db } from "@snapremote/db";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { recordAudit, type DbExec } from "../audit.js";
import { ApiError } from "../errors.js";

/**
 * Guest checkout: buyer-owned tables that move from a guest (anonymous) user to the real account when they sign in.
 * Orders (with their deliveries, recipients and care issues) move through moveGuestOrders, never wholesale. Not moved, on purpose: wallets, wallet_transactions, referral rows, subscriptions, reviews, notification prefs and push
 * subscriptions (a guest cannot create any of them: the API answers 403 account_required), and every ledger / journal row
 * (those reference payments and orders, never users, so reassigning an order's owner never touches an append-only table).
 */
const MOVED = [
  ["recipients", recipients, recipients.userId],
  ["checkout_quotes", checkoutQuotes, checkoutQuotes.userId],
  ["product_requests", productRequests, productRequests.userId],
] as const;

const actorOf = (id: string) => ({ type: "user" as const, id, email: null, roles: [], scopes: [] });


const hashClaimToken = (t: string) => createHash("sha256").update(t).digest("hex");
export const CLAIM_TOKEN_TTL_DAYS = 30;

/**
 * Moves the given guest orders to `to`: rekeys idempotency keys that collide with the account's own, reassigns the orders, their
 * care issues (by order) and the recipients their deliveries use, and rotates every tracking token so the link that was mailed
 * to the guest address stops working. Returns the number of orders moved.
 */
async function moveGuestOrders(tx: DbExec, from: string, to: string, orderIds: string[]): Promise<number> {
  if (!orderIds.length) return 0;
  // (user_id, idempotency_key) is unique: a guest order whose key the account already used gets a suffix instead of aborting the link.
  await tx.execute(sql`
    update ${orders} o set idempotency_key = o.idempotency_key || ':g' || substr(o.id::text, 1, 8)
    where o.id in (${sql.join(orderIds.map((i) => sql`${i}::uuid`), sql`, `)}) and o.idempotency_key is not null
      and exists (select 1 from ${orders} x where x.user_id = ${to}::uuid and x.idempotency_key = o.idempotency_key)`);
  const moved = await tx.update(orders).set({ userId: to, updatedAt: new Date() }).where(and(inArray(orders.id, orderIds), eq(orders.userId, from))).returning({ id: orders.id });
  const ids = moved.map((m) => m.id);
  if (!ids.length) return 0;
  await tx.update(careIssues).set({ userId: to }).where(and(inArray(careIssues.orderId, ids), eq(careIssues.userId, from)));
  const ds = await tx.select({ id: deliveries.id, recipientId: deliveries.recipientId }).from(deliveries).where(inArray(deliveries.orderId, ids));
  for (const d of ds) await tx.update(deliveries).set({ trackingTokenHash: `unissued:${randomBytes(16).toString("hex")}`, updatedAt: new Date() }).where(eq(deliveries.id, d.id));
  const rids = [...new Set(ds.map((d) => d.recipientId).filter((x): x is string => Boolean(x)))];
  if (rids.length) await tx.update(recipients).set({ userId: to }).where(and(inArray(recipients.id, rids), eq(recipients.userId, from)));
  return ids.length;
}

/**
 * Same browser: the guest signed in (OTP or Google) while holding the guest session. The cart and the guest's profile data join
 * the new account; an order moves only when its receipt address is unset or is the new account's own address. Orders mailed to some
 * other address stay with the guest user and are claimable through the claim link in that address's receipt mail.
 */
export async function linkGuestAccount(db: Db, anonymousUserId: string, newUser: { id: string }): Promise<void> {
  if (anonymousUserId === newUser.id) return;
  await db.transaction(async (tx) => {
    const [target] = await tx.select({ kind: users.kind, isAnonymous: users.isAnonymous, archivedAt: users.archivedAt, email: users.email }).from(users).where(eq(users.id, newUser.id)).limit(1);
    const [from] = await tx.select({ isAnonymous: users.isAnonymous }).from(users).where(eq(users.id, anonymousUserId)).limit(1);
    // Only a guest moves, and only into a live buyer account (never staff, never another guest).
    if (!target || target.kind !== "buyer" || target.isAnonymous || target.archivedAt || !from?.isAnonymous) return;
    const moved: Record<string, number> = {};
    for (const [name, table, col] of MOVED) {
      const rows = await tx.update(table).set({ userId: newUser.id } as never).where(eq(col, anonymousUserId)).returning({ id: table.id });
      moved[name] = rows.length;
    }
    const email = target.email.toLowerCase();
    const mine = await tx.select({ id: orders.id }).from(orders).where(and(eq(orders.userId, anonymousUserId), sql`(${orders.receiptEmail} is null or lower(${orders.receiptEmail}) = ${email})`));
    moved.orders = await moveGuestOrders(tx, anonymousUserId, newUser.id, mine.map((o) => o.id));
    // The guest's open cart is what they were just checking out: it wins over a stale open cart on the account.
    const guestOpen = await tx.select({ id: carts.id }).from(carts).where(and(eq(carts.userId, anonymousUserId), eq(carts.status, "open")));
    if (guestOpen.length) await tx.update(carts).set({ status: "abandoned", updatedAt: new Date() }).where(and(eq(carts.userId, newUser.id), eq(carts.status, "open")));
    moved.carts = (await tx.update(carts).set({ userId: newUser.id }).where(eq(carts.userId, anonymousUserId)).returning({ id: carts.id })).length;
    // Policy acceptances are unique per (user, kind, version): move the new ones, drop the duplicates (the guest user is deleted next).
    const dup = sql`exists (select 1 from ${policyAcceptances} p2 where p2.user_id = ${newUser.id} and p2.kind = ${policyAcceptances.kind} and p2.version = ${policyAcceptances.version})`;
    moved.policy_acceptances = (await tx.update(policyAcceptances).set({ userId: newUser.id }).where(and(eq(policyAcceptances.userId, anonymousUserId), sql`not ${dup}`)).returning({ id: policyAcceptances.id })).length;
    await tx.delete(policyAcceptances).where(and(eq(policyAcceptances.userId, anonymousUserId), dup));
    await recordAudit(tx, { actor: actorOf(newUser.id), action: "auth.guest_link", entityType: "user", entityId: newUser.id, after: { from: anonymousUserId, moved } });
  });
}

/** Issues a single-use claim token for the guest's orders mailed to `receiptEmail`. Only its hash is stored. Returns the raw token. */
export async function issueGuestClaimToken(tx: DbExec, guestUserId: string, receiptEmail: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await tx.insert(guestClaimTokens).values({ tokenHash: hashClaimToken(token), guestUserId, receiptEmail: receiptEmail.toLowerCase(), expiresAt: new Date(Date.now() + CLAIM_TOKEN_TTL_DAYS * 86_400_000) });
  return token;
}

/**
 * Other device: a signed-in buyer opens the claim link from a guest receipt mail. The token proves control of the receipt address
 * (the mail is the only place it exists), so the guest orders mailed to that address move to this account. Single use; replaying it
 * by the same account is a no-op.
 */
export async function claimGuestOrders(db: Db, user: { id: string }, token: string): Promise<{ claimed: number }> {
  return db.transaction(async (tx) => {
    const [u] = await tx.select({ kind: users.kind, isAnonymous: users.isAnonymous, archivedAt: users.archivedAt }).from(users).where(eq(users.id, user.id)).limit(1);
    if (!u || u.kind !== "buyer" || u.isAnonymous || u.archivedAt) throw new ApiError(403, "account_required", "Sign in with your account to claim these orders");
    const [t] = await tx.select().from(guestClaimTokens).where(eq(guestClaimTokens.tokenHash, hashClaimToken(token))).for("update").limit(1);
    if (!t) throw new ApiError(404, "invalid_claim_link", "This claim link is not valid");
    if (t.usedAt) {
      if (t.usedBy === user.id) return { claimed: 0 };
      throw new ApiError(410, "claim_link_used", "This claim link was already used");
    }
    if (t.expiresAt <= new Date()) throw new ApiError(410, "claim_link_expired", "This claim link has expired");
    const os = await tx.select({ id: orders.id }).from(orders).where(and(eq(orders.userId, t.guestUserId), sql`lower(${orders.receiptEmail}) = ${t.receiptEmail}`));
    const claimed = await moveGuestOrders(tx, t.guestUserId, user.id, os.map((o) => o.id));
    await tx.update(guestClaimTokens).set({ usedAt: new Date(), usedBy: user.id }).where(eq(guestClaimTokens.id, t.id));
    // Every other live link for the same guest and address is spent with it.
    await tx.update(guestClaimTokens).set({ usedAt: new Date(), usedBy: user.id }).where(and(eq(guestClaimTokens.guestUserId, t.guestUserId), eq(guestClaimTokens.receiptEmail, t.receiptEmail), isNull(guestClaimTokens.usedAt), ne(guestClaimTokens.id, t.id)));
    await recordAudit(tx, { actor: actorOf(user.id), action: "auth.guest_orders_claim", entityType: "user", entityId: user.id, after: { count: claimed, guest: t.guestUserId } });
    return { claimed };
  });
}

/**
 * Housekeeping: guest users that never placed an order and are older than `days`, with their sessions, carts, quotes and recipients.
 * Works in batches until nothing is left or the time budget runs out; ids that failed once are skipped so they cannot fill every batch.
 */
export async function deleteStaleGuests(db: Db, days = 30, opts: { batch?: number; budgetMs?: number } = {}): Promise<number> {
  const batch = opts.batch ?? 200;
  const deadline = Date.now() + (opts.budgetMs ?? 60_000);
  const failed = new Set<string>();
  let n = 0;
  while (Date.now() < deadline) {
    const skip = failed.size ? sql`and u.id not in (${sql.join([...failed].map((i) => sql`${i}::uuid`), sql`, `)})` : sql``;
    const stale = await db.execute(sql`
      select u.id from users u where u.is_anonymous = true and u.created_at < now() - make_interval(days => ${days})
        and not exists (select 1 from orders o where o.user_id = u.id) ${skip} limit ${batch}`);
    const rows = stale.rows as { id: string }[];
    if (rows.length === 0) break;
    for (const { id } of rows) {
      try {
        await db.transaction(async (tx) => {
          await tx.execute(sql`delete from sessions where user_id = ${id}::uuid`);
          await tx.execute(sql`delete from accounts where user_id = ${id}::uuid`);
          await tx.delete(checkoutQuotes).where(eq(checkoutQuotes.userId, id));
          await tx.delete(carts).where(eq(carts.userId, id));
          await tx.execute(sql`delete from addresses where recipient_id in (select id from recipients where user_id = ${id}::uuid)`);
          await tx.delete(recipients).where(eq(recipients.userId, id));
          await tx.delete(productRequests).where(eq(productRequests.userId, id));
          await tx.delete(policyAcceptances).where(eq(policyAcceptances.userId, id));
          await tx.delete(users).where(and(eq(users.id, id), eq(users.isAnonymous, true)));
        });
        n += 1;
      } catch (err) {
        failed.add(id);
        console.error("stale guest cleanup skipped", id, err);
      }
    }
  }
  return n;
}
