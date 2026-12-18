import { z } from "zod";
import { currencySchema } from "./commerce.js";
import { defineRoute } from "./index.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
/** Sent as the Idempotency-Key header over REST. Required. */
const idempotencyKey = z.string().min(8).max(128);

export const REFERRAL_STATES = ["pending", "rewarded", "void"] as const;
export const referralStateSchema = z.enum(REFERRAL_STATES);

export const referralCodeSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6,12}$/, "6 to 12 letters or digits");

export const myReferralSchema = z.object({
  code: z.string(),
  /** Path the buyer shares; the shop prefixes its own origin. */
  sharePath: z.string(),
  /** True once the buyer has claimed someone else's code. */
  referredByAnyone: z.boolean(),
  invited: z.number().int().nonnegative(),
  rewarded: z.number().int().nonnegative(),
  earned: z.array(z.object({ currency: currencySchema, amountMinor: z.number().int().nonnegative() })),
  /** What a successful referral pays, per currency. */
  rewards: z.array(z.object({ currency: currencySchema, amountMinor: z.number().int().positive() })),
});
export type MyReferralDto = z.infer<typeof myReferralSchema>;

export const getMyReferralRoute = defineRoute({
  name: "get_my_referral",
  method: "GET",
  path: "/v1/referral",
  input: z.object({}),
  output: myReferralSchema,
  scope: "self",
});

/** Claims a friend's code. Allowed once, and only before the buyer's first paid order. */
export const claimReferralRoute = defineRoute({
  name: "claim_referral",
  method: "POST",
  path: "/v1/referral/claim",
  input: z.object({ code: referralCodeSchema, idempotencyKey }),
  output: z.object({ referralId: uuid, state: referralStateSchema, replayed: z.boolean() }),
  scope: "self",
});

export const adminReferralSchema = z.object({
  id: uuid,
  referrerId: uuid,
  referrerEmail: z.string().nullable(),
  referredId: uuid,
  referredEmail: z.string().nullable(),
  code: z.string(),
  state: referralStateSchema,
  rewardMinor: z.number().int().nullable(),
  rewardCurrency: currencySchema.nullable(),
  rewardOrderId: uuid.nullable(),
  createdAt: iso,
  rewardedAt: iso.nullable(),
});
export type AdminReferralDto = z.infer<typeof adminReferralSchema>;

export const listAdminReferralsRoute = defineRoute({
  name: "list_admin_referrals",
  method: "GET",
  path: "/v1/admin/referrals",
  input: z.object({ state: referralStateSchema.optional(), limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) }),
  output: z.object({ referrals: z.array(adminReferralSchema) }),
  scope: "referrals:read",
});

/** Stops a pending referral from ever paying out (abuse). A rewarded one is final. */
export const voidReferralRoute = defineRoute({
  name: "void_referral",
  method: "POST",
  path: "/v1/admin/referrals/:id/void",
  input: z.object({ id: uuid, reason: z.string().trim().min(3).max(500), idempotencyKey }),
  /** clawedBackMinor: what was taken back from the referrer's wallet (0 unless the referral had been rewarded and part is unspent). */
  output: z.object({ referral: adminReferralSchema, clawedBackMinor: z.number().int().nonnegative() }),
  scope: "referrals:write",
});
