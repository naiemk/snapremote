import { acceptDisputeRoute, addDisputeEvidenceRoute, getDisputeRoute, listDisputesRoute, submitDisputeEvidenceRoute } from "@snapremote/schemas";
import { media } from "@snapremote/db";
import { eq } from "drizzle-orm";
import { ApiError } from "../errors.js";
import { acceptDispute, addEvidence, disputePack, evidenceDto, listDisputes, listEvidence, loadDispute, submitEvidence } from "../disputes/service.js";
import { implement, type RouteImpl } from "../registry.js";

export const disputeRouteImpls: RouteImpl[] = [
  implement(listDisputesRoute, {
    tags: ["disputes"],
    handler: async ({ db, input }) => ({ disputes: await listDisputes(db, input) }),
  }),

  implement(getDisputeRoute, {
    tags: ["disputes"],
    handler: async ({ db, input }) => {
      const { row, dto } = await loadDispute(db, input.id);
      return { dispute: dto, evidence: await listEvidence(db, row.id), pack: await disputePack(db, row) };
    },
  }),

  implement(addDisputeEvidenceRoute, {
    tags: ["disputes"],
    handler: async ({ db, principal, input }) => {
      if (input.mediaId) {
        const [m] = await db.select({ id: media.id }).from(media).where(eq(media.id, input.mediaId)).limit(1);
        if (!m) throw new ApiError(422, "media_not_found", "The evidence file does not exist");
      }
      const r = await addEvidence(db, { disputeId: input.id, kind: input.kind, mediaId: input.mediaId, note: input.note, actor: principal!, idempotencyKey: input.idempotencyKey });
      return { evidence: evidenceDto(r.evidence), replayed: r.replayed };
    },
    audit: { action: "dispute.evidence_added", entityType: "dispute", entityId: (i) => i.id, after: (o) => ({ evidenceId: o.evidence.id, kind: o.evidence.kind }), skip: (_b, o) => o.replayed },
  }),

  implement(submitDisputeEvidenceRoute, {
    tags: ["disputes"],
    handler: async ({ db, input }) => submitEvidence(db, { disputeId: input.id }),
    audit: { action: "dispute.evidence_submitted", entityType: "dispute", entityId: (i) => i.id, skip: (_b, o) => o.replayed },
  }),

  implement(acceptDisputeRoute, {
    tags: ["disputes"],
    handler: async ({ db, principal, input }) => {
      // Giving up a dispute is a person's decision, whatever scopes a token carries.
      if (!principal || principal.type === "token") throw new ApiError(403, "human_required", "A signed-in staff member must accept a dispute");
      return acceptDispute(db, { disputeId: input.id });
    },
    audit: { action: "dispute.accepted", entityType: "dispute", entityId: (i) => i.id, skip: (_b, o) => o.replayed },
  }),
];
