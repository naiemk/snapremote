import {
  acceptPoliciesRoute,
  getComplianceSettingsRoute,
  getLiveModeRoute,
  GATE_CHECKLIST,
  importSanctionsListRoute,
  listHeldOrdersRoute,
  listMyPolicyAcceptancesRoute,
  listPoliciesRoute,
  listSanctionsListsRoute,
  listScreeningHitsRoute,
  publishPolicyVersionRoute,
  resolveScreeningHitRoute,
  setLiveModeRoute,
  setProductRestrictedRoute,
  updateComplianceSettingsRoute,
  POLICY_KINDS,
  type PolicyKind,
  type ScreeningHitDto,
} from "@snapremote/schemas";
import { orders, users, policyAcceptances, policyVersions, products, sanctionsEntries, screeningChecks, settings } from "@snapremote/db";
import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { implement, type RouteImpl } from "../registry.js";
import { nameSkeleton, normalizeName } from "../compliance/match.js";
import { COMPLIANCE_KEY, LIVE_MODE_KEY, currentPolicies, loadComplianceSettings, requiredKinds, loadLiveMode, refreshHold, saveComplianceSettings } from "../compliance/service.js";

const actorId = (p: Principal | null): string => p?.id ?? "unknown";

type HitRow = typeof screeningChecks.$inferSelect;
const hitDto = (h: HitRow, orderRef: string | null): ScreeningHitDto => ({
  id: h.id,
  orderId: h.orderId,
  orderRef,
  subjectType: h.subjectType as ScreeningHitDto["subjectType"],
  subjectName: h.subjectName,
  matchedName: h.matchedName,
  listName: h.listName,
  score: h.score,
  status: h.status as ScreeningHitDto["status"],
  resolvedBy: h.resolvedBy,
  resolvedAt: h.resolvedAt?.toISOString() ?? null,
  resolutionNote: h.resolutionNote,
  createdAt: h.createdAt.toISOString(),
});

function userId(p: Principal | null): string {
  if (!p || p.type !== "user") throw new ApiError(403, "forbidden", "Only buyer accounts can do this");
  return p.id;
}

export const complianceRouteImpls: RouteImpl[] = [
  implement(listHeldOrdersRoute, {
    tags: ["compliance"],
    handler: async ({ db, input }) => {
      const open = sql<number>`(select count(*) from ${screeningChecks} sc where sc.order_id = ${orders.id} and sc.status = 'open')::int`;
      const rows = await db
        .select({ id: orders.id, ref: orders.ref, userId: orders.userId, email: sql<string>`case when ${users.isAnonymous} then coalesce(${orders.receiptEmail}, ${users.email}) else ${users.email} end`, total: orders.totalMinor, state: orders.state, currency: orders.currency, createdAt: orders.createdAt, open })
        .from(orders)
        .innerJoin(users, eq(users.id, orders.userId))
        .where(and(eq(orders.complianceHold, true), notInArray(orders.state, ["cancelled", "expired", "refunded"])))
        .orderBy(desc(orders.createdAt), desc(orders.id))
        .limit(input.limit)
        .offset(input.offset);
      return { orders: rows.map((r) => ({ orderId: r.id, orderRef: r.ref, buyerId: r.userId, buyerEmail: r.email, totalMinor: r.total === null ? null : Number(r.total), currency: r.currency, state: r.state, createdAt: r.createdAt.toISOString(), openHitCount: r.open })) };
    },
  }),

  // ---- screening ----
  implement(listScreeningHitsRoute, {
    tags: ["compliance"],
    handler: async ({ db, input }) => {
      const rows = await db
        .select({ h: screeningChecks, ref: orders.ref })
        .from(screeningChecks)
        .innerJoin(orders, eq(orders.id, screeningChecks.orderId))
        .where(input.status ? eq(screeningChecks.status, input.status) : undefined)
        .orderBy(desc(screeningChecks.createdAt))
        .limit(input.limit)
        .offset(input.offset);
      return { hits: rows.map((r) => hitDto(r.h, r.ref)) };
    },
  }),

  implement(resolveScreeningHitRoute, {
    tags: ["compliance"],
    handler: async ({ db, principal, input }) => {
      const [cur] = await db.select().from(screeningChecks).where(eq(screeningChecks.id, input.id)).for("update");
      if (!cur) throw new ApiError(404, "not_found", "Screening hit not found");
      if (cur.status !== "open") {
        // A replay (same Idempotency-Key, same decision and note) returns the first result instead of an error.
        if (input.idempotencyKey && cur.resolutionKey === input.idempotencyKey && cur.status === input.decision && cur.resolutionNote === input.note) {
          const [o0] = await db.select({ ref: orders.ref, hold: orders.complianceHold }).from(orders).where(eq(orders.id, cur.orderId)).limit(1);
          return { hit: hitDto(cur, o0?.ref ?? null), orderOnHold: o0?.hold ?? false };
        }
        throw new ApiError(409, "already_resolved", `This hit was already ${cur.status}`);
      }
      const [row] = await db
        .update(screeningChecks)
        .set({ status: input.decision, resolvedBy: actorId(principal), resolvedAt: new Date(), resolutionNote: input.note, resolutionKey: input.idempotencyKey ?? null })
        .where(eq(screeningChecks.id, input.id))
        .returning();
      const onHold = await refreshHold(db, cur.orderId);
      const [o] = await db.select({ ref: orders.ref }).from(orders).where(eq(orders.id, cur.orderId)).limit(1);
      return { hit: hitDto(row!, o?.ref ?? null), orderOnHold: onHold };
    },
    audit: {
      action: "compliance.screening_resolve",
      entityType: "screening_check",
      entityId: (i) => i.id,
      before: async ({ db, input }) => {
        const [r] = await db.select({ status: screeningChecks.status }).from(screeningChecks).where(eq(screeningChecks.id, input.id)).limit(1);
        return r ?? null;
      },
      after: (o, i) => ({ decision: i.decision, note: i.note, orderId: o.hit.orderId, orderOnHold: o.orderOnHold }),
    },
  }),

  implement(importSanctionsListRoute, {
    tags: ["compliance"],
    handler: async ({ db, input }) => {
      let deactivated = 0;
      if (input.replace) {
        const r = await db.update(sanctionsEntries).set({ active: false }).where(and(eq(sanctionsEntries.listName, input.listName), eq(sanctionsEntries.active, true))).returning({ id: sanctionsEntries.id });
        deactivated = r.length;
      }
      const active = new Set((await db.select({ n: sanctionsEntries.normalized }).from(sanctionsEntries).where(and(eq(sanctionsEntries.listName, input.listName), eq(sanctionsEntries.active, true)))).map((r) => r.n));
      const rows: (typeof sanctionsEntries.$inferInsert)[] = [];
      for (const e of input.entries) {
        for (const name of [e.name, ...(e.aliases ?? [])]) {
          const normalized = normalizeName(name);
          if (!normalized || active.has(normalized)) continue;
          active.add(normalized);
          rows.push({ listName: input.listName, name, normalized, skeleton: nameSkeleton(name), country: e.country ?? null, sourceRef: e.sourceRef ?? null });
        }
      }
      for (let i = 0; i < rows.length; i += 500) await db.insert(sanctionsEntries).values(rows.slice(i, i + 500));
      return { listName: input.listName, imported: rows.length, deactivated };
    },
    audit: { action: "compliance.sanctions_import", entityType: "sanctions_list", entityId: (i) => i.listName, after: (o) => o },
  }),

  implement(listSanctionsListsRoute, {
    tags: ["compliance"],
    handler: async ({ db }) => {
      const rows = await db
        .select({ listName: sanctionsEntries.listName, active: sql<number>`count(*) filter (where ${sanctionsEntries.active})::int`, last: sql<Date | null>`max(${sanctionsEntries.createdAt})` })
        .from(sanctionsEntries)
        .groupBy(sanctionsEntries.listName);
      return { lists: rows.map((r) => ({ listName: r.listName, active: r.active, lastImportedAt: r.last ? new Date(r.last).toISOString() : null })) };
    },
  }),

  // ---- limits ----
  implement(getComplianceSettingsRoute, { tags: ["compliance"], handler: async ({ db }) => loadComplianceSettings(db) }),

  implement(updateComplianceSettingsRoute, {
    tags: ["compliance"],
    handler: async ({ db, input }) => {
      const { requireAttestation, requiredPolicyKinds, perOrderMinor, periodDays, perBuyerPeriodMinor, perRecipientPeriodMinor } = input;
      const stored = await loadComplianceSettings(db);
      const next = { requireAttestation, requiredPolicyKinds: requiredPolicyKinds ?? stored.requiredPolicyKinds, perOrderMinor, periodDays, perBuyerPeriodMinor, perRecipientPeriodMinor };
      await db.insert(settings).values({ key: COMPLIANCE_KEY, value: next }).onConflictDoNothing();
      await db.select().from(settings).where(eq(settings.key, COMPLIANCE_KEY)).for("update");
      await saveComplianceSettings(db, next);
      return next;
    },
    audit: {
      action: "compliance.settings_update",
      entityType: "settings",
      entityId: () => COMPLIANCE_KEY,
      before: async ({ db }) => loadComplianceSettings(db),
      after: (o, i) => ({ ...o, reason: i.reason }),
    },
  }),

  implement(setProductRestrictedRoute, {
    tags: ["compliance"],
    handler: async ({ db, input }) => {
      const [row] = await db.update(products).set({ restricted: input.restricted }).where(eq(products.id, input.id)).returning({ id: products.id, slug: products.slug, restricted: products.restricted });
      if (!row) throw new ApiError(404, "not_found", "Product not found");
      return row;
    },
    audit: {
      action: "compliance.product_restricted",
      entityType: "product",
      entityId: (i) => i.id,
      before: async ({ db, input }) => {
        const [r] = await db.select({ restricted: products.restricted }).from(products).where(eq(products.id, input.id)).limit(1);
        return r ?? null;
      },
      after: (o, i) => ({ restricted: o.restricted, reason: i.reason }),
    },
  }),

  // ---- policies ----
  implement(listPoliciesRoute, {
    tags: ["compliance"],
    handler: async ({ db }) => ({ policies: (await currentPolicies(db)).map((p) => ({ kind: p.kind as PolicyKind, version: p.version, summary: p.summary, effectiveAt: p.effectiveAt.toISOString() })) }),
  }),

  implement(acceptPoliciesRoute, {
    tags: ["compliance"],
    handler: async ({ db, principal, input }) => {
      const uid = userId(principal);
      // Kinds that gate checkout must be pinned to the version the buyer was shown.
      const gating = requiredKinds(await loadComplianceSettings(db));
      const unpinned = input.kinds.filter((k) => gating.has(k) && !input.versions?.[k]);
      if (unpinned.length) throw new ApiError(400, "version_required", `Send the version you were shown for: ${unpinned.join(", ")} (versions.<kind>)`);
      const cur = (await currentPolicies(db)).filter((p) => input.kinds.includes(p.kind as PolicyKind));
      for (const p of cur) {
        const claimed = input.versions?.[p.kind as PolicyKind];
        if (claimed && claimed !== p.version) throw new ApiError(409, "policy_version_changed", `The ${p.kind} text changed; please review the latest version`);
      }
      if (cur.length) await db.insert(policyAcceptances).values(cur.map((p) => ({ userId: uid, kind: p.kind, version: p.version }))).onConflictDoNothing();
      const rows = await db.select().from(policyAcceptances).where(and(eq(policyAcceptances.userId, uid), inArray(policyAcceptances.version, cur.map((p) => p.version).concat("-"))));
      const want = new Set(cur.map((p) => `${p.kind}:${p.version}`));
      return { accepted: rows.filter((r) => want.has(`${r.kind}:${r.version}`)).map((r) => ({ kind: r.kind as PolicyKind, version: r.version, acceptedAt: r.acceptedAt.toISOString() })) };
    },
    audit: { action: "policy.accept", entityType: "user", entityId: (_i, _o) => null, after: (o) => ({ accepted: o.accepted.map((a) => `${a.kind}:${a.version}`) }) },
  }),

  implement(listMyPolicyAcceptancesRoute, {
    tags: ["compliance"],
    handler: async ({ db, principal }) => {
      const uid = userId(principal);
      const rows = await db.select().from(policyAcceptances).where(eq(policyAcceptances.userId, uid)).orderBy(desc(policyAcceptances.acceptedAt));
      const cur = await currentPolicies(db);
      const outstanding = POLICY_KINDS.filter((k) => {
        const p = cur.find((c) => c.kind === k);
        return p && !rows.some((r) => r.kind === k && r.version === p.version);
      });
      return { accepted: rows.map((r) => ({ kind: r.kind as PolicyKind, version: r.version, acceptedAt: r.acceptedAt.toISOString() })), outstanding };
    },
  }),

  implement(publishPolicyVersionRoute, {
    tags: ["compliance"],
    handler: async ({ db, input }) => {
      const effectiveAt = input.effectiveAt ? new Date(input.effectiveAt) : new Date();
      const [row] = await db.insert(policyVersions).values({ kind: input.kind, version: input.version, summary: input.summary ?? null, effectiveAt }).onConflictDoNothing().returning();
      if (!row) {
        const [prior] = await db.select().from(policyVersions).where(and(eq(policyVersions.kind, input.kind), eq(policyVersions.version, input.version))).limit(1);
        if (prior && (prior.summary ?? undefined) === input.summary) return { kind: prior.kind as PolicyKind, version: prior.version, summary: prior.summary, effectiveAt: prior.effectiveAt.toISOString() };
        throw new ApiError(409, "version_exists", "A different policy text was already published under this version");
      }
      return { kind: row.kind as PolicyKind, version: row.version, summary: row.summary, effectiveAt: row.effectiveAt.toISOString() };
    },
    audit: { action: "policy.publish", entityType: "policy", entityId: (i) => `${i.kind}:${i.version}`, after: (o) => o },
  }),

  // ---- live payments gate ----
  implement(getLiveModeRoute, { tags: ["compliance"], handler: async ({ db }) => loadLiveMode(db) }),

  implement(setLiveModeRoute, {
    tags: ["compliance"],
    handler: async ({ db, principal, input }) => {
      await db.insert(settings).values({ key: LIVE_MODE_KEY, value: {} }).onConflictDoNothing();
      await db.select().from(settings).where(eq(settings.key, LIVE_MODE_KEY)).for("update");
      const cur = await loadLiveMode(db);
      const checklist = input.checklist ?? cur.checklist;
      if (input.liveMode && !GATE_CHECKLIST.every((k) => checklist[k])) throw new ApiError(409, "gate_checklist_incomplete", "Every launch-gate checklist item must be confirmed before live payments can be enabled");
      const next = { liveMode: input.liveMode, checklist, changedAt: new Date().toISOString(), changedBy: actorId(principal), reason: input.reason };
      await db.insert(settings).values({ key: LIVE_MODE_KEY, value: next }).onConflictDoUpdate({ target: settings.key, set: { value: next, updatedAt: new Date() } });
      return next;
    },
    audit: {
      action: "payments.live_mode",
      entityType: "settings",
      entityId: () => LIVE_MODE_KEY,
      before: async ({ db }) => loadLiveMode(db),
    },
  }),
];
