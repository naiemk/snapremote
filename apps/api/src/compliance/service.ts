import { and, eq, gte, inArray, notInArray, sql } from "drizzle-orm";
import { deliveries, orderItems, orders, policyAcceptances, policyVersions, productVariants, products, sanctionsEntries, screeningChecks, settings, users } from "@snapremote/db";
import type { ComplianceSettings, GateChecklist, LiveModeDto } from "@snapremote/schemas";
import { recordAudit, type DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { bestMatch, normalizeName, type ListEntry } from "./match.js";

export const COMPLIANCE_KEY = "compliance.limits";
export const LIVE_MODE_KEY = "payments.live_mode";

export const DEFAULT_COMPLIANCE: ComplianceSettings = { requireAttestation: false, perOrderMinor: {}, periodDays: 30, perBuyerPeriodMinor: {}, perRecipientPeriodMinor: {} };

export async function loadComplianceSettings(db: Pick<DbExec, "select">): Promise<ComplianceSettings> {
  const [row] = await db.select().from(settings).where(eq(settings.key, COMPLIANCE_KEY)).limit(1);
  return { ...DEFAULT_COMPLIANCE, ...((row?.value ?? {}) as Partial<ComplianceSettings>) };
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
const INACTIVE_STATES = ["draft", "cancelled", "expired", "refunded"] as const;

export interface CheckoutBody {
  currency: string;
  totalMinor: number;
  deliveries: { cartDeliveryId: string; subtotalMinor: number; deliveryFeeMinor: number; lines: { variantId: string }[] }[];
}

/**
 * Refuses a checkout that breaks the restricted-items rule, the attestation requirement, the per-order limit or the per-period limits.
 * `recipientIds` maps cart delivery id to recipient id.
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
  if (s.requireAttestation) {
    const [att] = (await currentPolicies(db)).filter((p) => p.kind === "attestation");
    if (att) {
      const [ok] = await db.select({ id: policyAcceptances.id }).from(policyAcceptances).where(and(eq(policyAcceptances.userId, uid), eq(policyAcceptances.kind, "attestation"), eq(policyAcceptances.version, att.version))).limit(1);
      if (!ok) throw new ApiError(422, "attestation_required", "Please confirm the order declaration before checking out");
    }
  }
  const cur = body.currency;
  const perOrder = s.perOrderMinor[cur];
  if (perOrder !== undefined && body.totalMinor > perOrder) throw new ApiError(422, "order_limit_exceeded", "This order is above the maximum order amount");
  const since = new Date(Date.now() - s.periodDays * 86_400_000);
  const buyerCap = s.perBuyerPeriodMinor[cur];
  if (buyerCap !== undefined) {
    const [r] = await db
      .select({ sum: sql<string>`coalesce(sum(${orders.totalMinor}), 0)` })
      .from(orders)
      .where(and(eq(orders.userId, uid), eq(orders.currency, cur), gte(orders.createdAt, since), notInArray(orders.state, [...INACTIVE_STATES])));
    if (BigInt(r?.sum ?? "0") + BigInt(body.totalMinor) > BigInt(buyerCap)) throw new ApiError(422, "period_limit_exceeded", "This order would exceed your spending limit for the period");
  }
  const recCap = s.perRecipientPeriodMinor[cur];
  if (recCap !== undefined) {
    const want = new Map<string, number>();
    for (const d of body.deliveries) {
      const rid = recipientIds.get(d.cartDeliveryId);
      if (rid) want.set(rid, (want.get(rid) ?? 0) + d.subtotalMinor + d.deliveryFeeMinor);
    }
    for (const [rid, add] of want) {
      const [r] = await db
        .select({ sum: sql<string>`coalesce(sum(${orderItems.lineTotalMinor}), 0)` })
        .from(orderItems)
        .innerJoin(deliveries, eq(deliveries.id, orderItems.deliveryId))
        .innerJoin(orders, eq(orders.id, deliveries.orderId))
        .where(and(eq(deliveries.recipientId, rid), eq(orders.currency, cur), gte(orders.createdAt, since), notInArray(orders.state, [...INACTIVE_STATES])));
      if (BigInt(r?.sum ?? "0") + BigInt(add) > BigInt(recCap)) throw new ApiError(422, "recipient_limit_exceeded", "This recipient would receive more than the limit for the period");
    }
  }
}

// ---- sanctions screening (cmp-01) ---------------------------------------------------------------------------------
/**
 * Screens the buyer and every recipient of a freshly inserted order. Hits are stored for staff review and put the order on hold.
 * Runs inside the order transaction. Returns the number of hits.
 */
export async function screenOrder(tx: DbExec, order: { id: string; userId: string }, actor: Principal | null): Promise<number> {
  const entries: ListEntry[] = (await tx.select().from(sanctionsEntries).where(eq(sanctionsEntries.active, true))).map((e) => ({ id: e.id, name: e.name, normalized: e.normalized, listName: e.listName }));
  if (!entries.length) return 0;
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
  for (const s of subjects) {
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
  await tx.update(orders).set({ complianceHold: hold }).where(eq(orders.id, orderId));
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
