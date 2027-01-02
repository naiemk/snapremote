import { and, eq, gte, inArray, notInArray, sql } from "drizzle-orm";
import { deliveries, orderItems, orders, policyAcceptances, policyVersions, productVariants, products, sanctionsEntries, screeningChecks, settings, users } from "@snapremote/db";
import type { ComplianceSettings, GateChecklist, LiveModeDto } from "@snapremote/schemas";
import { recordAudit, type DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { notifyHeldOrderReleased } from "../subscriptions/service.js";
import { bestMatch, nameTokens, normalizeName, skeleton, type ListEntry } from "./match.js";

export const COMPLIANCE_KEY = "compliance.limits";
export const LIVE_MODE_KEY = "payments.live_mode";

export const DEFAULT_COMPLIANCE: ComplianceSettings = { requireAttestation: false, requiredPolicyKinds: ["terms", "privacy", "refunds"], perOrderMinor: {}, periodDays: 30, perBuyerPeriodMinor: {}, perRecipientPeriodMinor: {} };

export async function loadComplianceSettings(db: Pick<DbExec, "select">): Promise<ComplianceSettings> {
  const [row] = await db.select().from(settings).where(eq(settings.key, COMPLIANCE_KEY)).limit(1);
  const v = { ...DEFAULT_COMPLIANCE, ...((row?.value ?? {}) as Partial<ComplianceSettings>) };
  return { ...v, requiredPolicyKinds: v.requiredPolicyKinds.filter((k) => (k as string) !== "attestation") };
}

export async function saveComplianceSettings(db: Pick<DbExec, "insert">, s: ComplianceSettings): Promise<void> {
  await db.insert(settings).values({ key: COMPLIANCE_KEY, value: s }).onConflictDoUpdate({ target: settings.key, set: { value: s, updatedAt: new Date() } });
}

// ---- policies -----------------------------------------------------------------------------------------------------
/** The latest effective version of each policy kind. */
export async function currentPolicies(db: Pick<DbExec, "select">) {
  const rows = await db.select().from(policyVersions).where(sql`${policyVersions.effectiveAt} <= now()`).orderBy(sql`${policyVersions.effectiveAt} desc, ${policyVersions.createdAt} desc`);
  const seen = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!seen.has(r.kind)) seen.set(r.kind, r);
  return [...seen.values()];
}

// ---- checkout rules (cmp-02) --------------------------------------------------------------------------------------
/** Every other state counts toward the limits, drafts included: an order is committed before payment starts and a failed rail leaves it a draft that can still be paid later. */
const INACTIVE_STATES = ["cancelled", "expired", "refunded"] as const;

export interface CheckoutBody {
  currency: string;
  totalMinor: number;
  deliveries: { cartDeliveryId: string; subtotalMinor: number; deliveryFeeMinor: number; lines: { variantId: string }[] }[];
}

/** The policy kinds that gate checkout: the configured kinds, plus the attestation iff requireAttestation is on. */
export function requiredKinds(s: ComplianceSettings): Set<string> {
  const req = new Set<string>(s.requiredPolicyKinds.filter((k) => (k as string) !== "attestation"));
  if (s.requireAttestation) req.add("attestation");
  return req;
}

/**
 * Refuses a buyer who has not accepted the current version of every required policy kind (policies_required, or attestation_required when only the attestation is missing).
 * Enforced where an order or subscription is created; payOrder does not re-check it (the rule applies at order creation).
 */
export async function assertPoliciesAccepted(db: Pick<DbExec, "select">, uid: string, s?: ComplianceSettings): Promise<void> {
  s ??= await loadComplianceSettings(db);
  const current = await currentPolicies(db);
  const required = requiredKinds(s);
  // Fail closed for the attestation when required but nothing is published to accept; other kinds are skipped until published.
  if (s.requireAttestation && !current.some((p) => p.kind === "attestation")) throw new ApiError(422, "attestation_required", "The order declaration is required but not available yet; checkout is paused");
  const targets = current.filter((p) => required.has(p.kind));
  if (targets.length) {
    const accepted = await db.select({ kind: policyAcceptances.kind, version: policyAcceptances.version }).from(policyAcceptances).where(and(eq(policyAcceptances.userId, uid), inArray(policyAcceptances.kind, targets.map((p) => p.kind))));
    const have = new Set(accepted.map((a) => `${a.kind}:${a.version}`));
    const missing = targets.filter((p) => !have.has(`${p.kind}:${p.version}`)).map((p) => p.kind);
    if (missing.length === 1 && missing[0] === "attestation") throw new ApiError(422, "attestation_required", "Please confirm the order declaration before checking out");
    if (missing.length) throw new ApiError(422, "policies_required", `Please accept the current ${missing.join(", ")} before checking out`);
  }
}

/**
 * Refuses a checkout that breaks the restricted-items rule, the per-order limit or the per-period limits.
 * `recipientIds` maps cart delivery id to recipient id. Policy acceptance is NOT checked here (it must not block the quote); see assertPoliciesAccepted.
 */
export async function assertCheckoutCompliance(db: DbExec, uid: string, body: CheckoutBody, recipientIds: Map<string, string | null>): Promise<void> {
  const variantIds = [...new Set(body.deliveries.flatMap((d) => d.lines.map((l) => l.variantId)))];
  if (variantIds.length) {
    const blocked = await db
      .select({ slug: products.slug })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(and(inArray(productVariants.id, variantIds), eq(products.restricted, true)));
    if (blocked.length) throw new ApiError(422, "restricted_item", `This item cannot be ordered through the shop: ${[...new Set(blocked.map((b) => b.slug))].join(", ")}`);
  }
  const s = await loadComplianceSettings(db);
  const cur = body.currency;
  // Fail closed: caps exist for some currency but not this one (e.g. USD caps set, EUR order) -> refuse until the owner sets them.
  const capMaps = [s.perOrderMinor, s.perBuyerPeriodMinor, s.perRecipientPeriodMinor];
  if (capMaps.some((m) => Object.keys(m).length > 0 && m[cur] === undefined)) {
    throw new ApiError(422, "limit_unconfigured", `No compliance limits are configured for ${cur}`);
  }
  const perOrder = s.perOrderMinor[cur];
  if (perOrder !== undefined && body.totalMinor > perOrder) throw new ApiError(422, "order_limit_exceeded", `Orders are limited to ${perOrder} minor units (${cur}) for now`, { limitMinor: String(perOrder), currency: cur });
  const since = new Date(Date.now() - s.periodDays * 86_400_000);
  // Period sums count USD and EUR orders together at par (migration 0030 moved every country from USD to EUR), so pre-switch USD
  // spend still counts against the EUR cap. Over-counting is the safe side.
  const sumCurrencies = cur === "EUR" || cur === "USD" ? ["EUR", "USD"] : [cur];
  const buyerCap = s.perBuyerPeriodMinor[cur];
  if (buyerCap !== undefined) {
    // Serialise this buyer's checkouts until the order insert commits, so concurrent checkouts cannot both pass the sum.
    await db.execute(sql`select pg_advisory_xact_lock(hashtext(${"cmp-buyer:" + uid}))`);
    const [r] = await db
      .select({ sum: sql<string>`coalesce(sum(${orders.totalMinor}), 0)` })
      .from(orders)
      .where(and(eq(orders.userId, uid), inArray(orders.currency, sumCurrencies), gte(orders.createdAt, since), notInArray(orders.state, [...INACTIVE_STATES])));
    if (BigInt(r?.sum ?? "0") + BigInt(body.totalMinor) > BigInt(buyerCap)) throw new ApiError(422, "period_limit_exceeded", "This order would exceed your spending limit for the period", { limitMinor: String(buyerCap), currency: cur, periodDays: s.periodDays });
  }
  const recCap = s.perRecipientPeriodMinor[cur];
  if (recCap !== undefined) {
    const want = new Map<string, number>();
    for (const d of body.deliveries) {
      const rid = recipientIds.get(d.cartDeliveryId);
      if (rid) want.set(rid, (want.get(rid) ?? 0) + d.subtotalMinor + d.deliveryFeeMinor);
    }
    // Same lock order for everyone (buyer first, then recipients sorted), so concurrent checkouts cannot deadlock.
    for (const rid of [...want.keys()].sort()) await db.execute(sql`select pg_advisory_xact_lock(hashtext(${"cmp-rcpt:" + rid}))`);
    for (const [rid, add] of want) {
      const [r] = await db
        .select({ sum: sql<string>`coalesce(sum(${orderItems.lineTotalMinor}), 0)` })
        .from(orderItems)
        .innerJoin(deliveries, eq(deliveries.id, orderItems.deliveryId))
        .innerJoin(orders, eq(orders.id, deliveries.orderId))
        .where(and(eq(deliveries.recipientId, rid), inArray(orders.currency, sumCurrencies), gte(orders.createdAt, since), notInArray(orders.state, [...INACTIVE_STATES])));
      if (BigInt(r?.sum ?? "0") + BigInt(add) > BigInt(recCap)) throw new ApiError(422, "recipient_limit_exceeded", "This recipient would receive more than the limit for the period", { limitMinor: String(recCap), currency: cur, periodDays: s.periodDays });
    }
  }
}

// ---- sanctions screening (cmp-01) ---------------------------------------------------------------------------------
/** Active list entries sharing at least one name-token skeleton (fuzzily) with the name. Uses the pg_trgm GIN index. */
async function candidateEntries(tx: DbExec, name: string): Promise<ListEntry[]> {
  const all = nameTokens(name);
  const toks = [...new Set(all.map(skeleton).filter((t) => t.length >= 2))];
  // Tokens whose skeleton is too short for trigrams must be spelled the same: match them by token equality in a separate query (expression GIN index).
  const shorts = [...new Set(all.filter((t) => t.length >= 2 && skeleton(t).length < 2))];
  const rows: (typeof sanctionsEntries.$inferSelect)[] = [];
  if (toks.length) {
    const any = sql.join(toks.map((t) => sql`${t} <% ${sanctionsEntries.skeleton}`), sql` or `);
    rows.push(...(await tx.select().from(sanctionsEntries).where(and(eq(sanctionsEntries.active, true), sql`(${any})`))));
  }
  for (const t of shorts) {
    rows.push(...(await tx.select().from(sanctionsEntries).where(and(eq(sanctionsEntries.active, true), sql`string_to_array(${sanctionsEntries.normalized}, ' ') @> array[${t}]::text[]`))));
  }
  return [...new Map(rows.map((e) => [e.id, e])).values()].map((e) => ({ id: e.id, name: e.name, normalized: e.normalized, listName: e.listName }));
}

/**
 * Screens the buyer and every recipient of a freshly inserted order. Hits are stored for staff review and put the order on hold.
 * Runs inside the order transaction. Returns the number of hits.
 */
export async function screenOrder(tx: DbExec, order: { id: string; userId: string }, actor: Principal | null): Promise<number> {
  const [buyer] = await tx.select({ name: users.name }).from(users).where(eq(users.id, order.userId)).limit(1);
  const subjects: { type: "buyer" | "recipient"; name: string }[] = [];
  if (buyer?.name) subjects.push({ type: "buyer", name: buyer.name });
  const ds = await tx.select({ snap: deliveries.addressSnapshot }).from(deliveries).where(eq(deliveries.orderId, order.id));
  const names = new Set<string>();
  for (const d of ds) {
    const n = (d.snap as { recipient?: { name?: string } } | null)?.recipient?.name;
    if (n && !names.has(normalizeName(n))) {
      names.add(normalizeName(n));
      subjects.push({ type: "recipient", name: n });
    }
  }
  let hits = 0;
  // Trigram prefilter in SQL (GIN index on the skeleton); the JS scorer only sees the candidates.
  await tx.execute(sql`select set_config('pg_trgm.word_similarity_threshold', '0.4', true)`);
  for (const s of subjects) {
    const entries = await candidateEntries(tx, s.name);
    const m = bestMatch(s.name, entries);
    if (!m) continue;
    hits += 1;
    const [row] = await tx.insert(screeningChecks).values({ orderId: order.id, subjectType: s.type, subjectName: s.name, matchedEntryId: m.entry.id, matchedName: m.entry.name, listName: m.entry.listName, score: m.score }).returning();
    await recordAudit(tx, { actor, system: !actor, action: "compliance.screening_hit", entityType: "screening_check", entityId: row!.id, after: { orderId: order.id, subjectType: s.type, listName: m.entry.listName, score: m.score } });
  }
  if (hits) {
    await tx.update(orders).set({ complianceHold: true }).where(eq(orders.id, order.id));
    await recordAudit(tx, { actor, system: !actor, action: "compliance.order_hold", entityType: "order", entityId: order.id, after: { hits } });
  }
  return hits;
}

/** After a hit is resolved: the hold lifts once no hit on the order is open or confirmed. */
export async function refreshHold(tx: DbExec, orderId: string): Promise<boolean> {
  const [r] = await tx.select({ n: sql<number>`count(*)::int` }).from(screeningChecks).where(and(eq(screeningChecks.orderId, orderId), inArray(screeningChecks.status, ["open", "confirmed"])));
  const hold = (r?.n ?? 0) > 0;
  const [was] = await tx.select({ hold: orders.complianceHold }).from(orders).where(eq(orders.id, orderId)).limit(1).for("update");
  await tx.update(orders).set({ complianceHold: hold }).where(eq(orders.id, orderId));
  // Released while waiting for payment: the pay link the subscription flow withheld goes out now.
  if (was?.hold && !hold) await notifyHeldOrderReleased(tx, orderId);
  return hold;
}

export function assertNotOnHold(order: { complianceHold: boolean }): void {
  if (order.complianceHold) throw new ApiError(409, "order_on_hold", "This order is on hold for a routine compliance review. We will contact you; you do not need to do anything.");
}

// ---- live-payments gate (cmp-04) ----------------------------------------------------------------------------------
const EMPTY_CHECKLIST: GateChecklist = { counselOpinion: false, processorAccount: false, trademarkCheck: false, fulfillerTerms: false };

export async function loadLiveMode(db: Pick<DbExec, "select">): Promise<LiveModeDto> {
  const [row] = await db.select().from(settings).where(eq(settings.key, LIVE_MODE_KEY)).limit(1);
  const v = (row?.value ?? {}) as Partial<LiveModeDto>;
  return { liveMode: v.liveMode === true, checklist: { ...EMPTY_CHECKLIST, ...(v.checklist ?? {}) }, changedAt: v.changedAt ?? null, changedBy: v.changedBy ?? null, reason: v.reason ?? null };
}

/** Refuses a rail that talks to a real processor (live keys) while the gate is closed. */
export async function assertLiveGate(db: Pick<DbExec, "select">, rail: { live?: boolean }): Promise<void> {
  if (!rail.live) return;
  if (!(await loadLiveMode(db)).liveMode) throw new ApiError(409, "live_mode_closed", "Live payments are not enabled yet. Use sandbox keys until the launch gate is open.");
}
