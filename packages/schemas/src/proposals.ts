import { z } from "zod";
import { currencySchema } from "./commerce.js";
import { defineRoute } from "./index.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
/** Sent as the Idempotency-Key header over REST. Required. */
const idempotencyKey = z.string().min(8).max(128);

export const PROPOSAL_KINDS = ["refund", "credit"] as const;
export const PROPOSAL_STATUSES = ["pending", "approved", "rejected", "executed", "failed"] as const;
export const proposalStatusSchema = z.enum(PROPOSAL_STATUSES);

export const refundProposalPayloadSchema = z.object({
  orderId: uuid,
  amountMinor: z.number().int().positive(),
  reason: z.string().min(3).max(500),
  deliveryId: uuid.optional(),
});

export const proposalSchema = z.object({
  id: uuid,
  kind: z.enum(PROPOSAL_KINDS),
  payload: refundProposalPayloadSchema.extend({ currency: currencySchema }),
  status: proposalStatusSchema,
  proposedByType: z.string(),
  proposedById: z.string(),
  decidedBy: uuid.nullable(),
  decidedAt: iso.nullable(),
  decisionNote: z.string().nullable(),
  /** Outcome of executing an approved proposal: { refundId, refundState } or { error }. */
  result: z.record(z.string(), z.unknown()).nullable(),
  createdAt: iso,
});
export type Proposal = z.infer<typeof proposalSchema>;

/** Never moves money: it queues a pending proposal for a human. kind "credit" proposes a wallet credit to the order's buyer; approving it issues the credit exactly once. */
export const proposeResolutionRoute = defineRoute({
  name: "propose_resolution",
  method: "POST",
  path: "/v1/ops/proposals",
  input: z.object({ kind: z.enum(PROPOSAL_KINDS), ...refundProposalPayloadSchema.shape, idempotencyKey }),
  output: proposalSchema,
  scope: "orders:write",
});
export const listProposalsRoute = defineRoute({
  name: "list_proposals",
  method: "GET",
  path: "/v1/ops/proposals",
  input: z.object({ status: proposalStatusSchema.optional(), limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) }),
  output: z.object({ proposals: z.array(proposalSchema) }),
  scope: "orders:read",
});
/** Human staff session only (proposals:decide is a human-only scope). Executes the refund exactly once. */
export const approveProposalRoute = defineRoute({
  name: "approve_proposal",
  method: "POST",
  path: "/v1/ops/proposals/:id/approve",
  input: z.object({ id: uuid, note: z.string().max(500).optional(), idempotencyKey }),
  output: proposalSchema,
  scope: "proposals:decide",
});
export const rejectProposalRoute = defineRoute({
  name: "reject_proposal",
  method: "POST",
  path: "/v1/ops/proposals/:id/reject",
  input: z.object({ id: uuid, note: z.string().max(500).optional(), idempotencyKey }),
  output: proposalSchema,
  scope: "proposals:decide",
});
