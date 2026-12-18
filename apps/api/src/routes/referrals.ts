import { claimReferralRoute, getMyReferralRoute, listAdminReferralsRoute, voidReferralRoute, type AdminReferralDto } from "@snapremote/schemas";
import { referrals, users, type Db } from "@snapremote/db";
import { alias } from "drizzle-orm/pg-core";
import { desc, eq, inArray, sql } from "drizzle-orm";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { implement, type RouteImpl } from "../registry.js";
import { claimReferral, ensureReferralCode, REFERRAL_REWARD_MINOR, voidRewardedReferral } from "../referrals/service.js";

function buyerId(p: Principal | null): string {
  if (!p || p.type !== "user") throw new ApiError(403, "forbidden", "Only buyer accounts have a referral code");
  return p.id;
}

async function adminDtos(db: Db, ids: string[]): Promise<AdminReferralDto[]> {
  if (!ids.length) return [];
  const referrer = alias(users, "referrer");
  const referred = alias(users, "referred");
  const rows = await db
    .select({ r: referrals, referrerEmail: referrer.email, referredEmail: referred.email })
    .from(referrals)
    .innerJoin(referrer, eq(referrer.id, referrals.referrerId))
    .innerJoin(referred, eq(referred.id, referrals.referredId))
    .where(inArray(referrals.id, ids))
    .orderBy(desc(referrals.createdAt));
  return rows.map(({ r, referrerEmail, referredEmail }) => ({
    id: r.id,
    referrerId: r.referrerId,
    referrerEmail,
    referredId: r.referredId,
    referredEmail,
    code: r.code,
    state: r.state as AdminReferralDto["state"],
    rewardMinor: r.rewardMinor === null ? null : Number(r.rewardMinor),
    rewardCurrency: r.rewardCurrency as AdminReferralDto["rewardCurrency"],
    rewardOrderId: r.rewardOrderId,
    createdAt: r.createdAt.toISOString(),
    rewardedAt: r.rewardedAt?.toISOString() ?? null,
  }));
}

export const referralRouteImpls: RouteImpl[] = [
  implement(getMyReferralRoute, {
    tags: ["referrals"],
    // Reads, but creates the buyer's code on first use (idempotent, not a staff mutation).
    handler: async ({ db, principal }) => {
      const uid = buyerId(principal);
      const code = await ensureReferralCode(db, uid);
      const rows = await db
        .select({ state: referrals.state, cur: referrals.rewardCurrency, minor: sql<string>`coalesce(sum(${referrals.rewardMinor}), 0)::text`, n: sql<number>`count(*)::int` })
        .from(referrals)
        .where(eq(referrals.referrerId, uid))
        .groupBy(referrals.state, referrals.rewardCurrency);
      const [mine] = await db.select({ id: referrals.id }).from(referrals).where(eq(referrals.referredId, uid)).limit(1);
      const earned = rows.filter((r) => r.state === "rewarded" && r.cur).map((r) => ({ currency: r.cur as "USD", amountMinor: Number(r.minor) }));
      return {
        code,
        sharePath: `/?ref=${code}`,
        referredByAnyone: !!mine,
        invited: rows.filter((r) => r.state !== "void").reduce((a, r) => a + r.n, 0),
        rewarded: rows.filter((r) => r.state === "rewarded").reduce((a, r) => a + r.n, 0),
        earned,
        rewards: Object.entries(REFERRAL_REWARD_MINOR).map(([currency, a]) => ({ currency: currency as "USD", amountMinor: Number(a) })),
      };
    },
  }),

  implement(claimReferralRoute, {
    tags: ["referrals"],
    handler: async ({ db, principal, input }) => {
      const r = await claimReferral(db, { userId: buyerId(principal), code: input.code, idempotencyKey: input.idempotencyKey });
      return { state: r.referral.state as "pending" | "rewarded" | "void", replayed: r.replayed, referralId: r.referral.id };
    },
    audit: { action: "referral.claim", entityType: "referral", entityId: (_i, o) => o.referralId, skip: (_b, o) => o.replayed, after: (o, i) => ({ code: i.code, state: o.state }) },
  }),

  implement(listAdminReferralsRoute, {
    tags: ["referrals", "ops"],
    handler: async ({ db, input }) => {
      const ids = await db
        .select({ id: referrals.id })
        .from(referrals)
        .where(input.state ? eq(referrals.state, input.state) : undefined)
        .orderBy(desc(referrals.createdAt))
        .limit(input.limit)
        .offset(input.offset);
      return { referrals: await adminDtos(db as unknown as Db, ids.map((i) => i.id)) };
    },
  }),

  implement(voidReferralRoute, {
    tags: ["referrals", "ops"],
    handler: async ({ db, input }) => {
      const [cur] = await db.select().from(referrals).where(eq(referrals.id, input.id)).for("update");
      if (!cur) throw new ApiError(404, "not_found", "Referral not found");
      let clawed = 0n;
      if (cur.state === "rewarded") clawed = (await voidRewardedReferral(db, cur)).clawedBackMinor;
      else if (cur.state === "pending") await db.update(referrals).set({ state: "void", voidedAt: new Date() }).where(eq(referrals.id, cur.id));
      const [out] = await adminDtos(db as unknown as Db, [cur.id]);
      return { referral: out!, clawedBackMinor: Number(clawed) };
    },
    audit: {
      action: "referral.void",
      entityType: "referral",
      entityId: (i) => i.id,
      before: async ({ db, input }) => {
        const [r] = await db.select({ state: referrals.state }).from(referrals).where(eq(referrals.id, input.id)).limit(1);
        return r ?? null;
      },
      skip: (b) => (b as { state: string } | null)?.state === "void",
      after: (o, i) => ({ state: o.referral.state, reason: i.reason, clawedBackMinor: o.clawedBackMinor }),
    },
  }),
];
