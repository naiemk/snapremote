import { z } from "zod";
import { currencySchema } from "./commerce.js";
import { defineRoute } from "./index.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
/** Sent as the Idempotency-Key header over REST. Required. */
const idempotencyKey = z.string().min(8).max(128);

export const DISPUTE_STATES = ["open", "evidence_submitted", "won", "lost", "accepted"] as const;
export const disputeStateSchema = z.enum(DISPUTE_STATES);
export type DisputeState = z.infer<typeof disputeStateSchema>;

export const DISPUTE_EVIDENCE_KINDS = ["receipt", "pod_photo", "recipient_confirmation", "gift_message", "other"] as const;
export const disputeEvidenceKindSchema = z.enum(DISPUTE_EVIDENCE_KINDS);

export const disputeSchema = z.object({
  id: uuid,
  rail: z.enum(["fake", "paypal", "crypto", "wallet"]),
  providerDisputeId: z.string(),
  paymentId: uuid.nullable(),
  orderId: uuid.nullable(),
  orderNumber: z.string().nullable(),
  currency: currencySchema,
  /** Integer minor units. */
  amountMinor: z.number().int().safe(),
  feeMinor: z.number().int().safe(),
  reason: z.string().nullable(),
  state: disputeStateSchema,
  responseDueAt: iso.nullable(),
  openedAt: iso,
  resolvedAt: iso.nullable(),
  outcome: z.string().nullable(),
  /** Part lost on resolution, integer minor units; null until resolved. */
  lostMinor: z.number().int().safe().nullable(),
  /** Set when a person must look (conflict, mismatch, unknown outcome, no payment). */
  flag: z.string().nullable(),
  evidenceCount: z.number().int(),
});
export type Dispute = z.infer<typeof disputeSchema>;

export const disputeEvidenceSchema = z.object({
  id: uuid,
  disputeId: uuid,
  kind: disputeEvidenceKindSchema,
  mediaId: uuid.nullable(),
  note: z.string().nullable(),
  createdBy: uuid,
  createdAt: iso,
});
export type DisputeEvidence = z.infer<typeof disputeEvidenceSchema>;

/** What we can assemble from our own records to answer a chargeback. */
export const disputePackSchema = z.object({
  orderNumber: z.string().nullable(),
  orderTotalMinor: z.number().int().safe().nullable(),
  payment: z.object({ id: uuid, providerPaymentId: z.string(), amountMinor: z.number().int().safe(), currency: currencySchema, capturedAt: iso.nullable() }).nullable(),
  proofOfDelivery: z.array(z.object({ deliveryId: uuid, recipientName: z.string().nullable(), signedAt: iso.nullable(), photoMediaId: uuid.nullable() })),
  giftMessages: z.array(z.string()),
});

export const listDisputesRoute = defineRoute({
  name: "list_disputes",
  method: "GET",
  path: "/v1/disputes",
  input: z.object({ state: disputeStateSchema.optional(), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0) }),
  output: z.object({ disputes: z.array(disputeSchema) }),
  scope: "disputes:read",
});

export const getDisputeRoute = defineRoute({
  name: "get_dispute",
  method: "GET",
  path: "/v1/disputes/:id",
  input: z.object({ id: uuid }),
  output: z.object({ dispute: disputeSchema, evidence: z.array(disputeEvidenceSchema), pack: disputePackSchema }),
  scope: "disputes:read",
});

export const addDisputeEvidenceRoute = defineRoute({
  name: "add_dispute_evidence",
  method: "POST",
  path: "/v1/disputes/:id/evidence",
  input: z
    .object({ id: uuid, kind: disputeEvidenceKindSchema, mediaId: uuid.optional(), note: z.string().min(1).max(2000).optional(), idempotencyKey })
    .refine((v) => v.mediaId !== undefined || v.note !== undefined, "Give a mediaId or a note"),
  output: z.object({ evidence: disputeEvidenceSchema, replayed: z.boolean() }),
  scope: "disputes:write",
});

/** Marks the evidence as submitted (open -> evidence_submitted). Sending it to the rail's dispute API is a later step. */
export const submitDisputeEvidenceRoute = defineRoute({
  name: "submit_dispute_evidence",
  method: "POST",
  path: "/v1/disputes/:id/submit",
  input: z.object({ id: uuid, idempotencyKey }),
  output: z.object({ dispute: disputeSchema, replayed: z.boolean() }),
  scope: "disputes:write",
});

/** Human staff only (disputes:decide): give up the dispute and book the loss. */
export const acceptDisputeRoute = defineRoute({
  name: "accept_dispute",
  method: "POST",
  path: "/v1/disputes/:id/accept",
  input: z.object({ id: uuid, idempotencyKey }),
  output: z.object({ dispute: disputeSchema, replayed: z.boolean() }),
  scope: "disputes:decide",
});
