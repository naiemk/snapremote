import { z } from "zod";
import { defineRoute } from "./route.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
const locale = z.enum(["en", "sv", "fa", "tr"]);
const E164 = /^\+[1-9]\d{6,14}$/;

export const deletionRequestSchema = z.object({
  id: uuid,
  userId: uuid,
  status: z.enum(["pending", "processed", "rejected"]),
  requestedAt: iso,
  processedAt: iso.nullable(),
  note: z.string().nullable(),
});
export type DeletionRequestDto = z.infer<typeof deletionRequestSchema>;

export const accountProfileSchema = z.object({
  id: uuid,
  email: z.string(),
  name: z.string().nullable(),
  locale,
  phone: z.string().nullable(),
  marketingConsent: z.boolean(),
  createdAt: iso,
  /** The open (pending) deletion request, if any. */
  deletionRequest: deletionRequestSchema.nullable(),
});
export type AccountProfile = z.infer<typeof accountProfileSchema>;

export const getAccountRoute = defineRoute({
  name: "get_account",
  method: "GET",
  path: "/v1/account",
  input: z.object({}),
  output: accountProfileSchema,
  scope: "self",
});

export const updateAccountRoute = defineRoute({
  name: "update_account",
  method: "PATCH",
  path: "/v1/account",
  input: z
    .object({
      name: z.string().trim().min(1).max(120).optional(),
      locale: locale.optional(),
      /** E.164, or null to remove. */
      phone: z.string().regex(E164, "Phone must be in E.164 format, e.g. +46701234567").nullable().optional(),
      marketingConsent: z.boolean().optional(),
    })
    .refine((v) => Object.keys(v).length > 0, "Nothing to update"),
  output: accountProfileSchema,
  scope: "self",
});

export const accountExportSchema = z.object({
  generatedAt: iso,
  format: z.literal("snapremote-export/1"),
  profile: accountProfileSchema,
  recipients: z.array(z.record(z.string(), z.unknown())),
  addresses: z.array(z.record(z.string(), z.unknown())),
  orders: z.array(z.record(z.string(), z.unknown())),
  deliveries: z.array(z.record(z.string(), z.unknown())),
  orderItems: z.array(z.record(z.string(), z.unknown())),
  wallets: z.array(z.record(z.string(), z.unknown())),
  walletTransactions: z.array(z.record(z.string(), z.unknown())),
  subscriptions: z.array(z.record(z.string(), z.unknown())),
  careIssues: z.array(z.record(z.string(), z.unknown())),
  reviews: z.array(z.record(z.string(), z.unknown())),
  careMessages: z.array(z.record(z.string(), z.unknown())),
  payments: z.array(z.record(z.string(), z.unknown())),
  refunds: z.array(z.record(z.string(), z.unknown())),
  walletTopups: z.array(z.record(z.string(), z.unknown())),
  cryptoInvoices: z.array(z.record(z.string(), z.unknown())),
  referralCodes: z.array(z.record(z.string(), z.unknown())),
  referrals: z.array(z.record(z.string(), z.unknown())),
  productRequests: z.array(z.record(z.string(), z.unknown())),
  disputes: z.array(z.record(z.string(), z.unknown())),
  pushSubscriptions: z.array(z.record(z.string(), z.unknown())),
  sessions: z.array(z.record(z.string(), z.unknown())),
  notificationPreferences: z.array(z.record(z.string(), z.unknown())),
  policyAcceptances: z.array(z.record(z.string(), z.unknown())),
  deletionRequests: z.array(deletionRequestSchema),
});
export type AccountExport = z.infer<typeof accountExportSchema>;

export const exportAccountRoute = defineRoute({
  name: "export_account_data",
  method: "GET",
  path: "/v1/account/export",
  input: z.object({}),
  output: accountExportSchema,
  scope: "self",
});

export const requestAccountDeletionRoute = defineRoute({
  name: "request_account_deletion",
  method: "POST",
  path: "/v1/account/deletion-request",
  input: z.object({
    /** Re-confirmation: the account email, typed by the buyer. */
    confirmEmail: z.string().trim().min(3).max(320),
  }),
  output: deletionRequestSchema,
  scope: "self",
});

/** Account-only (not a guest route). The single-use token comes from the guest receipt mail; replaying it as the same account is a no-op. */
export const claimGuestOrdersRoute = defineRoute({
  name: "claim_guest_orders",
  method: "POST",
  path: "/v1/account/claim-guest-orders",
  input: z.object({ token: z.string().min(20).max(200) }),
  output: z.object({ claimed: z.number().int().nonnegative() }),
  scope: "self",
});

export const listAccountDeletionsRoute = defineRoute({
  name: "list_account_deletions",
  method: "GET",
  path: "/v1/admin/account-deletions",
  input: z.object({ status: z.enum(["pending", "processed", "rejected"]).optional() }),
  output: z.object({ requests: z.array(deletionRequestSchema) }),
  scope: "customers:read",
});

export const processAccountDeletionRoute = defineRoute({
  name: "process_account_deletion",
  method: "POST",
  path: "/v1/admin/account-deletions/:id/process",
  input: z.object({
    id: uuid,
    decision: z.enum(["erase", "reject"]),
    note: z.string().trim().max(500).optional(),
  }),
  output: deletionRequestSchema,
  scope: "privacy:process",
});
