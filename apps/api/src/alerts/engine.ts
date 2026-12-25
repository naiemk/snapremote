import { DEFAULT_ALERT_THRESHOLDS, alertThresholdsSchema, type AlertRule, type AlertThresholds } from "@snapremote/schemas";
import { settings, type Db } from "@snapremote/db";
import { eq, sql } from "drizzle-orm";

export const ALERT_THRESHOLDS_KEY = "alerts.thresholds";
const LOCK_KEY = "alerts-evaluate";

export interface Finding {
  rule: AlertRule;
  severity: "info" | "warn" | "critical";
  dedupKey: string;
  entityType: string;
  entityId: string;
  title: string;
  /** Version of the entity (state, updated_at, ...): a wont_fix dismissal holds only while it is unchanged. */
  fingerprint: string;
  detail: Record<string, unknown>;
}

export interface EvaluationResult {
  created: number;
  updated: number;
  autoResolved: number;
  reopened: number;
  /** Rules that threw: their alerts are left untouched this run. */
  failedRules: { rule: string; error: string }[];
  /** Rules not due yet (trial balance runs at most hourly unless forced). */
  skippedRules: string[];
}

export const ENGINE_STATE_KEY = "alerts.engine";
/** The trial balance scans the whole ledger, so the scheduled job runs it at most this often. */
const TRIAL_BALANCE_EVERY_MS = 3600_000;
interface EngineState {
  lastRunAt: string | null;
  failedRules: { rule: string; error: string }[];
  trialBalanceAt: string | null;
}

export async function loadEngineStatus(db: Conn): Promise<{ lastRunAt: string | null; failedRules: { rule: string; error: string }[] }> {
  const [row] = await db.select().from(settings).where(eq(settings.key, ENGINE_STATE_KEY)).limit(1);
  const v = (row?.value ?? {}) as Partial<EngineState>;
  return { lastRunAt: v.lastRunAt ?? null, failedRules: v.failedRules ?? [] };
}

type Conn = Pick<Db, "select" | "execute">;
const rowsOf = async <T>(db: Conn, q: ReturnType<typeof sql>): Promise<T[]> => (await db.execute(q)).rows as T[];

/** Stored thresholds merged over the defaults; a corrupt value falls back to the defaults rather than stopping the job. */
export async function loadThresholds(db: Conn): Promise<AlertThresholds> {
  const [row] = await db.select().from(settings).where(eq(settings.key, ALERT_THRESHOLDS_KEY)).limit(1);
  const merged = alertThresholdsSchema.safeParse({ ...DEFAULT_ALERT_THRESHOLDS, ...((row?.value as object | undefined) ?? {}) });
  return merged.success ? merged.data : DEFAULT_ALERT_THRESHOLDS;
}

const sev = (overdue: number, threshold: number): "warn" | "critical" => (overdue >= threshold * 3 ? "critical" : "warn");

/** Deliveries not finished after their window closed (window end, or end of day without a window, in the area's timezone). */
async function orderStuck(db: Conn, now: string, t: AlertThresholds): Promise<Finding[]> {
  const rows = await rowsOf<{ delivery_id: string; delivery_ref: string; order_ref: string; state: string; overdue_min: string }>(
    db,
    sql`select d.id as delivery_id, d.ref as delivery_ref, o.ref as order_ref, d.state::text as state,
        floor(extract(epoch from (${now}::timestamptz - ((d.delivery_date + coalesce(w.ends_at, time '23:59:59')) at time zone coalesce(a.timezone, 'UTC')))) / 60)::text as overdue_min
      from deliveries d
      join orders o on o.id = d.order_id
      left join delivery_windows w on w.id = d.window_id
      left join service_areas a on a.id = d.service_area_id
      where o.state in ('paid', 'in_progress', 'partially_refunded')
        and d.state not in ('delivered', 'cancelled')
        and ((d.delivery_date + coalesce(w.ends_at, time '23:59:59')) at time zone coalesce(a.timezone, 'UTC')) + make_interval(mins => ${t.orderStuckMinutes}) < ${now}::timestamptz`,
  );
  return rows.map((r) => ({
    rule: "order_stuck",
    severity: sev(Number(r.overdue_min), t.orderStuckMinutes),
    dedupKey: `order_stuck:${r.delivery_id}`,
    entityType: "delivery",
    entityId: r.delivery_id,
    title: `Delivery ${r.delivery_ref} (order ${r.order_ref}) is ${r.state} and ${r.overdue_min} minutes past its window`,
    fingerprint: r.state,
    detail: { deliveryRef: r.delivery_ref, orderRef: r.order_ref, state: r.state, overdueMinutes: Number(r.overdue_min) },
  }));
}

/** A refund that is superseded by a later non-failed retry (same payment, amount and care issue) is not stuck. */
const superseded = sql`exists (select 1 from refunds r2 where r2.id <> r.id and r2.state <> 'failed' and r2.payment_id = r.payment_id
  and r2.amount_minor = r.amount_minor and r2.created_at >= r.created_at and r2.care_issue_id is not distinct from r.care_issue_id)`;

async function refundStuck(db: Conn, now: string, t: AlertThresholds): Promise<Finding[]> {
  const rows = await rowsOf<{ id: string; state: string; fp: string; order_ref: string; amount: string; currency: string; age_min: string }>(
    db,
    sql`select r.id, r.state::text as state, r.updated_at::text as fp, o.ref as order_ref, r.amount_minor::text as amount, r.currency::text as currency,
        floor(extract(epoch from (${now}::timestamptz - r.updated_at)) / 60)::text as age_min
      from refunds r join orders o on o.id = r.order_id
      where r.state in ('pending', 'failed')
        and r.updated_at + make_interval(mins => ${t.refundStuckMinutes}) < ${now}::timestamptz
        and not (r.state = 'failed' and (${superseded} or exists (select 1 from care_issues c where c.id = r.care_issue_id and c.status = 'resolved')))`,
  );
  return rows.map((r) => ({
    rule: "refund_stuck",
    severity: r.state === "failed" ? "critical" : sev(Number(r.age_min), t.refundStuckMinutes),
    dedupKey: `refund_stuck:${r.id}`,
    entityType: "refund",
    entityId: r.id,
    title: `Refund of ${r.amount} ${r.currency} on order ${r.order_ref} is ${r.state} for ${r.age_min} minutes`,
    fingerprint: `${r.state}:${r.fp}`,
    detail: { orderRef: r.order_ref, state: r.state, amountMinor: r.amount, currency: r.currency, ageMinutes: Number(r.age_min) },
  }));
}

/** A support credit that failed after its issue was already marked resolved: the buyer was told they were credited. */
async function careRefundFailed(db: Conn): Promise<Finding[]> {
  const rows = await rowsOf<{ id: string; fp: string; issue_ref: string; issue_id: string; order_ref: string; amount: string; currency: string }>(
    db,
    sql`select r.id, r.updated_at::text as fp, c.ref as issue_ref, c.id as issue_id, o.ref as order_ref, r.amount_minor::text as amount, r.currency::text as currency
      from refunds r
      join care_issues c on c.id = r.care_issue_id
      join orders o on o.id = r.order_id
      where r.state = 'failed' and c.status = 'resolved' and not ${superseded}`,
  );
  return rows.map((r) => ({
    rule: "care_refund_failed",
    severity: "critical",
    dedupKey: `care_refund_failed:${r.id}`,
    entityType: "refund",
    entityId: r.id,
    title: `Credit of ${r.amount} ${r.currency} for resolved issue ${r.issue_ref} (order ${r.order_ref}) failed`,
    fingerprint: r.fp,
    detail: { issueId: r.issue_id, issueRef: r.issue_ref, orderRef: r.order_ref, amountMinor: r.amount, currency: r.currency },
  }));
}

/**
 * Money captured on an order that could not take it. The payment service marks these itself (`payment.orphan_capture` audit row) and
 * refunds them in full under the key `<pid>:orphan:<pid>`; alert when that refund has not succeeded N minutes after capture, whatever the order state.
 */
async function paymentOrphan(db: Conn, now: string, t: AlertThresholds): Promise<Finding[]> {
  const rows = await rowsOf<{ id: string; order_ref: string; order_state: string; amount: string; currency: string; refund_state: string; age_min: string }>(
    db,
    sql`select p.id, o.ref as order_ref, o.state::text as order_state, p.amount_minor::text as amount, p.currency::text as currency,
        coalesce((select r.state::text from refunds r where r.payment_id = p.id and r.idempotency_key = p.id::text || ':orphan:' || p.id::text), 'none') as refund_state,
        floor(extract(epoch from (${now}::timestamptz - p.captured_at)) / 60)::text as age_min
      from payments p join orders o on o.id = p.order_id
      where exists (select 1 from audit_log a where a.action = 'payment.orphan_capture' and a.entity_type = 'payment' and a.entity_id = p.id::text)
        and not exists (select 1 from refunds r where r.payment_id = p.id and r.idempotency_key = p.id::text || ':orphan:' || p.id::text and r.state = 'succeeded')
        and p.captured_at + make_interval(mins => ${t.orphanPaymentMinutes}) < ${now}::timestamptz`,
  );
  return rows.map((r) => ({
    rule: "payment_orphan",
    severity: "critical",
    dedupKey: `payment_orphan:${r.id}`,
    entityType: "payment",
    entityId: r.id,
    title: `Payment of ${r.amount} ${r.currency} captured on ${r.order_state} order ${r.order_ref} was not refunded (refund ${r.refund_state}) after ${r.age_min} minutes`,
    fingerprint: r.refund_state,
    detail: { orderRef: r.order_ref, orderState: r.order_state, amountMinor: r.amount, refundState: r.refund_state, currency: r.currency, ageMinutes: Number(r.age_min) },
  }));
}

/** A capture below the order total on an order still waiting for payment: the order is not paid and the buyer's money is held. */
async function paymentUnderpaid(db: Conn, now: string, t: AlertThresholds): Promise<Finding[]> {
  const rows = await rowsOf<{ id: string; order_ref: string; amount: string; expected: string; currency: string; age_min: string }>(
    db,
    sql`select p.id, o.ref as order_ref, p.amount_minor::text as amount, i.amount_minor::text as expected, p.currency::text as currency,
        floor(extract(epoch from (${now}::timestamptz - p.captured_at)) / 60)::text as age_min
      from payments p
      join payment_intents i on i.id = p.intent_id
      join orders o on o.id = p.order_id
      where i.state = 'underpaid' and o.state in ('draft', 'awaiting_payment')
        and p.captured_at + make_interval(mins => ${t.orphanPaymentMinutes}) < ${now}::timestamptz`,
  );
  return rows.map((r) => ({
    rule: "payment_underpaid",
    severity: "warn",
    dedupKey: `payment_underpaid:${r.id}`,
    entityType: "payment",
    entityId: r.id,
    title: `Order ${r.order_ref} received ${r.amount} of ${r.expected} ${r.currency} and is still unpaid after ${r.age_min} minutes`,
    fingerprint: r.id,
    detail: { orderRef: r.order_ref, amountMinor: r.amount, expectedMinor: r.expected, currency: r.currency, ageMinutes: Number(r.age_min) },
  }));
}

async function trialBalance(db: Conn, t: AlertThresholds): Promise<Finding[]> {
  const rows = await rowsOf<{ currency: string; debit: string; credit: string; diff: string }>(
    db,
    sql`select currency::text as currency, sum(debit_minor)::text as debit, sum(credit_minor)::text as credit, (sum(debit_minor) - sum(credit_minor))::text as diff
      from journal_lines group by currency having abs(sum(debit_minor) - sum(credit_minor)) > ${t.trialBalanceToleranceMinor}`,
  );
  return rows.map((r) => ({
    rule: "trial_balance",
    severity: "critical",
    dedupKey: `trial_balance:${r.currency}`,
    entityType: "currency",
    entityId: r.currency,
    title: `Trial balance for ${r.currency} is off by ${r.diff} minor units`,
    fingerprint: r.diff,
    detail: { currency: r.currency, debitMinor: r.debit, creditMinor: r.credit, differenceMinor: r.diff },
  }));
}

async function careOpenTooLong(db: Conn, now: string, t: AlertThresholds): Promise<Finding[]> {
  const rows = await rowsOf<{ id: string; ref: string; status: string; category: string; age_h: string }>(
    db,
    sql`select id, ref, status, category, floor(extract(epoch from (${now}::timestamptz - created_at)) / 3600)::text as age_h
      from care_issues where status <> 'resolved' and created_at + make_interval(hours => ${t.careOpenHours}) < ${now}::timestamptz`,
  );
  return rows.map((r) => ({
    rule: "care_open_too_long",
    severity: sev(Number(r.age_h), t.careOpenHours),
    dedupKey: `care_open_too_long:${r.id}`,
    entityType: "care_issue",
    entityId: r.id,
    title: `Care issue ${r.ref} (${r.category}) has been ${r.status} for ${r.age_h} hours`,
    fingerprint: r.status,
    detail: { issueRef: r.ref, status: r.status, category: r.category, ageHours: Number(r.age_h) },
  }));
}

/** Crypto money that arrived outside the happy path (under, over, late): it was credited to the wallet and ops should know. */
async function cryptoPaymentAnomaly(db: Conn, now: string): Promise<Finding[]> {
  const rows = await rowsOf<{ id: string; provider_id: string; anomaly: string; anomaly_minor: string | null; amount: string; currency: string; ref: string | null }>(
    db,
    sql`select c.id, c.provider_id, c.anomaly, c.anomaly_minor::text as anomaly_minor, c.amount_minor::text as amount, c.currency::text as currency,
        (select o.ref from payment_intents i join orders o on o.id = i.order_id where i.id = c.intent_id) as ref
      from crypto_invoices c
      where c.anomaly is not null and (c.anomaly = 'shortfall_pending' or c.updated_at > ${now}::timestamptz - interval '14 days')
        and (c.anomaly <> 'shortfall_pending' or c.updated_at < ${now}::timestamptz - interval '1 hour')`,
  );
  return rows.map((r) => ({
    rule: "crypto_payment_anomaly",
    severity: "warn",
    dedupKey: `crypto_payment_anomaly:${r.id}:${r.anomaly}`,
    entityType: "crypto_invoice",
    entityId: r.id,
    title: `Crypto invoice ${r.provider_id}${r.ref ? ` (order ${r.ref})` : ""}: ${r.anomaly} payment of ${r.anomaly_minor ?? "?"} ${r.currency} (invoice ${r.amount}), ${r.anomaly === "needs_review" ? "held for manual review, not credited (anything received up to the invoice amount was credited to the wallet; if the order could not take it, it stayed there)" : r.anomaly === "shortfall_pending" ? "credited to the wallet but the order payment from the wallet is still pending after retries" : r.anomaly === "credited_to_wallet" ? "credited to the wallet; the order could not take it, left there for the buyer" : "credited to the wallet"}`,
    fingerprint: `${r.anomaly}:${r.anomaly_minor ?? ""}`,
    detail: { providerId: r.provider_id, anomaly: r.anomaly, anomalyMinor: r.anomaly_minor, amountMinor: r.amount, currency: r.currency, orderRef: r.ref },
  }));
}

/** The latest reconciliation run: every failed check is a critical alert until a later run passes it. */
async function reconciliation(db: Conn, now: string): Promise<Finding[]> {
  const rows = await rowsOf<{ id: string; stale: boolean; checks: { check: string; currency: string; expectedMinor: string; actualMinor: string; diffMinor: string; ok: boolean; detail?: unknown }[] }>(
    db,
    sql`select id, checks, created_at < ${now}::timestamptz - interval '26 hours' as stale from reconciliation_runs order by created_at desc, id desc limit 1`,
  );
  const run = rows[0];
  const stale: Finding[] = !run || run.stale ? [{
      rule: "reconciliation",
      severity: "critical",
      dedupKey: "reconciliation:stale",
      entityType: "reconciliation_run",
      entityId: run?.id ?? "none",
      title: "No reconciliation run in the last 26 hours: the daily job is not running",
      fingerprint: run?.id ?? "none",
      detail: { latestRunId: run?.id ?? null },
    }] : [];
  if (!run) return stale;
  // A stale run's failed checks stay open: the mismatch has not been shown to be fixed.
  return stale.concat(run.checks
    .filter((c) => !c.ok)
    .map((c) => ({
      rule: "reconciliation" as const,
      severity: "critical" as const,
      dedupKey: `reconciliation:${c.check}:${c.currency}`,
      entityType: "reconciliation_run",
      entityId: run.id,
      title: `Reconciliation ${c.check} for ${c.currency} is off by ${c.diffMinor} minor units`,
      fingerprint: String(c.diffMinor),
      detail: { check: c.check, currency: c.currency, expectedMinor: c.expectedMinor, actualMinor: c.actualMinor, differenceMinor: c.diffMinor, runId: run.id },
    })));
}

/** Disputes still waiting for our response: warn while open, critical when the response is due within 48 hours or overdue. */
async function disputeOpenDeadline(db: Conn, now: string): Promise<Finding[]> {
  const rows = await rowsOf<{ id: string; provider_id: string; state: string; amount: string; currency: string; due: string | null; hours_left: string | null; ref: string | null }>(
    db,
    sql`select d.id, d.provider_dispute_id as provider_id, d.state, d.amount_minor::text as amount, d.currency::text as currency,
        d.response_due_at::text as due, (extract(epoch from (d.response_due_at - ${now}::timestamptz)) / 3600)::text as hours_left,
        (select o.ref from orders o where o.id = d.order_id) as ref
      from disputes d where d.state in ('open', 'evidence_submitted')`,
  );
  return rows.map((r) => {
    const hoursLeft = r.hours_left === null ? null : Number(r.hours_left);
    const urgent = r.state === "open" && hoursLeft !== null && hoursLeft <= 48;
    return {
      rule: "dispute_open_deadline" as const,
      severity: urgent ? ("critical" as const) : ("warn" as const),
      dedupKey: `dispute:open_deadline:${r.id}`,
      entityType: "dispute",
      entityId: r.id,
      title: `Dispute ${r.provider_id}${r.ref ? ` (order ${r.ref})` : ""} for ${r.amount} ${r.currency} is ${r.state === "open" ? "awaiting our evidence" : "awaiting the rail's decision"}${hoursLeft === null ? "" : hoursLeft < 0 ? ", response overdue" : `, response due in ${Math.floor(hoursLeft)}h`}`,
      fingerprint: r.state,
      detail: { providerDisputeId: r.provider_id, state: r.state, amountMinor: r.amount, currency: r.currency, responseDueAt: r.due, orderRef: r.ref },
    };
  });
}

/** Disputes a person must look at: no payment match, currency or amount mismatch, unknown or conflicting outcome. */
async function disputeFlagged(db: Conn): Promise<Finding[]> {
  const rows = await rowsOf<{ id: string; provider_id: string; flag: string; state: string; amount: string; currency: string }>(
    db,
    sql`select d.id, d.provider_dispute_id as provider_id, d.flag, d.state, d.amount_minor::text as amount, d.currency::text as currency from disputes d where d.flag is not null`,
  );
  return rows.map((r) => ({
    rule: "dispute_flagged" as const,
    severity: r.flag === "no_payment" ? ("warn" as const) : ("critical" as const),
    dedupKey: `dispute:flagged:${r.id}`,
    entityType: "dispute",
    entityId: r.id,
    title: `Dispute ${r.provider_id} (${r.state}) needs review: ${r.flag.replace(/_/g, " ")}`,
    fingerprint: r.flag,
    detail: { providerDisputeId: r.provider_id, flag: r.flag, state: r.state, amountMinor: r.amount, currency: r.currency },
  }));
}

/** Vendor receipts whose product cost exceeds the order-time estimate by more than the threshold (docs/05: fulfillment.reconciled -> costOverrun). */
async function costOverrun(db: Conn, t: AlertThresholds): Promise<Finding[]> {
  const rows = await rowsOf<{ id: string; delivery_id: string; ref: string; products: string; est: string; bps: string }>(
    db,
    sql`select rc.id, rc.delivery_id, d.ref, rc.products_irr_minor::text as products, rc.estimated_irr_minor::text as est,
          ((rc.products_irr_minor - rc.estimated_irr_minor) * 10000 / rc.estimated_irr_minor)::text as bps
        from receipt_captures rc join deliveries d on d.id = rc.delivery_id
        where rc.estimated_irr_minor > 0 and (rc.products_irr_minor - rc.estimated_irr_minor) * 10000 > ${t.costOverrunBps}::bigint * rc.estimated_irr_minor`,
  );
  return rows.map((r) => ({
    rule: "cost_overrun" as const,
    severity: Number(r.bps) >= t.costOverrunBps * 3 ? ("critical" as const) : ("warn" as const),
    dedupKey: `receipt:cost_overrun:${r.id}`,
    entityType: "delivery",
    entityId: r.delivery_id,
    title: `Vendor cost for ${r.ref} is ${(Number(r.bps) / 100).toFixed(1)}% over the estimate (${r.products} vs ${r.est} IRR)`,
    fingerprint: r.bps,
    detail: { receiptId: r.id, deliveryRef: r.ref, actualIrrMinor: r.products, estimatedIrrMinor: r.est, overrunBps: r.bps, thresholdBps: t.costOverrunBps },
  }));
}

export const EVALUATED_RULES: readonly AlertRule[] = [
  "order_stuck", "refund_stuck", "care_refund_failed", "payment_orphan", "payment_underpaid", "crypto_payment_anomaly", "trial_balance", "care_open_too_long", "reconciliation", "dispute_open_deadline", "dispute_flagged", "cost_overrun",
];

type RuleFn = (db: Conn, now: string, t: AlertThresholds) => Promise<Finding[]>;
const RULE_FNS: Record<AlertRule, RuleFn> = {
  order_stuck: orderStuck,
  refund_stuck: refundStuck,
  care_refund_failed: (db) => careRefundFailed(db),
  payment_orphan: paymentOrphan,
  payment_underpaid: paymentUnderpaid,
  crypto_payment_anomaly: (db, n) => cryptoPaymentAnomaly(db, n),
  trial_balance: (db, _n, t) => trialBalance(db, t),
  care_open_too_long: careOpenTooLong,
  reconciliation: (db, n) => reconciliation(db, n),
  dispute_open_deadline: (db, n) => disputeOpenDeadline(db, n),
  dispute_flagged: (db) => disputeFlagged(db),
  cost_overrun: (db, _n, t) => costOverrun(db, t),
  // Raised by disable_country, not evaluated: it is an event, resolved by a human.
  country_disabled: async () => [],
};

/** Runs one rule inside a savepoint when the handle is a transaction, so a failing query cannot poison the others. */
function guarded<T>(db: Conn, fn: (c: Conn) => Promise<T>): Promise<T> {
  const tx = (db as Partial<Db>).transaction;
  return tx ? (db as Db).transaction((sp) => fn(sp as unknown as Conn)) : fn(db);
}

export interface RuleRun {
  findings: Finding[];
  /** Rules that completed: only their alerts may be auto-resolved. */
  ran: AlertRule[];
  failed: { rule: AlertRule; error: string }[];
}

/** Pure read: every condition that currently holds. One failing rule is reported, not thrown. */
export async function findAlerts(db: Conn, now: Date, t: AlertThresholds, opts: { skip?: ReadonlySet<AlertRule>; log?: EngineLog } = {}): Promise<RuleRun> {
  const n = now.toISOString();
  const out: RuleRun = { findings: [], ran: [], failed: [] };
  for (const rule of EVALUATED_RULES) {
    if (opts.skip?.has(rule)) continue;
    try {
      out.findings.push(...(await guarded(db, (c) => RULE_FNS[rule](c, n, t))));
      out.ran.push(rule);
    } catch (e) {
      const error = (e as Error).message.slice(0, 500);
      out.failed.push({ rule, error });
      opts.log?.error({ rule, err: error }, "alerts: rule failed");
    }
  }
  return out;
}

export interface EngineLog {
  error: (obj: object, msg: string) => void;
}

const rank = (col: ReturnType<typeof sql>) => sql`(case ${col} when 'critical' then 2 when 'warn' then 1 else 0 end)`;

/**
 * Upserts one alert per dedup key, wakes expired snoozes and resolves (auto) the open alerts whose condition has cleared.
 * Serialised by an advisory lock so overlapping runs (cron plus a manual run) cannot interleave.
 * A rule that throws is recorded and skipped; the others still commit. `force` also runs the hourly trial balance.
 */
export async function evaluateAlerts(db: Db, opts: { now?: Date; force?: boolean; log?: EngineLog } = {}): Promise<EvaluationResult> {
  const now = opts.now ?? new Date();
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${LOCK_KEY}))`);
    const thresholds = await loadThresholds(tx);
    const [stateRow] = await tx.select().from(settings).where(eq(settings.key, ENGINE_STATE_KEY)).limit(1);
    const state = (stateRow?.value ?? {}) as Partial<EngineState>;
    const skip = new Set<AlertRule>();
    if (!opts.force && state.trialBalanceAt && now.getTime() - new Date(state.trialBalanceAt).getTime() < TRIAL_BALANCE_EVERY_MS) skip.add("trial_balance");
    const run = await findAlerts(tx, now, thresholds, { skip, ...(opts.log ? { log: opts.log } : {}) });
    const n = now.toISOString();

    // wont_fix dismissals: the latest resolution of a key suppresses it while the entity fingerprint is unchanged.
    const keys = JSON.stringify(run.findings.map((f) => f.dedupKey));
    const dismissed = (await tx.execute(sql`select distinct on (dedup_key) dedup_key, resolution, fingerprint, severity from alerts
      where status = 'resolved' and dedup_key in (select jsonb_array_elements_text(${keys}::jsonb)) order by dedup_key, resolved_at desc nulls last`)).rows as { dedup_key: string; resolution: string; fingerprint: string; severity: string }[];
    const sevRank = (v: string) => (v === "critical" ? 2 : v === "warn" ? 1 : 0);
    const suppressed = new Map(dismissed.filter((d) => d.resolution === "wont_fix").map((d) => [d.dedup_key, d]));
    // A dismissal holds only while the entity is unchanged AND the severity has not risen past what was dismissed.
    const findings = run.findings.filter((f) => {
      const d = suppressed.get(f.dedupKey);
      return !d || d.fingerprint !== f.fingerprint || sevRank(f.severity) > sevRank(d.severity);
    });
    const liveKeys = JSON.stringify(findings.map((f) => f.dedupKey));

    let created = 0;
    let updated = 0;
    // Snoozes that expired while the condition still holds are reopened by the upsert below.
    const [wake] = (await tx.execute(sql`select count(*)::int as n from alerts where status = 'snoozed' and snoozed_until <= ${n}::timestamptz
      and dedup_key in (select jsonb_array_elements_text(${liveKeys}::jsonb))`)).rows as { n: number }[];
    const reopened = wake?.n ?? 0;
    const raised = sql`${rank(sql`excluded.severity`)} > ${rank(sql`alerts.severity`)}`;
    const expired = sql`alerts.status = 'snoozed' and alerts.snoozed_until <= excluded.last_seen_at`;
    for (const f of findings) {
      const res = await tx.execute(sql`
        insert into alerts (rule, severity, dedup_key, entity_type, entity_id, title, fingerprint, detail, first_seen_at, last_seen_at)
        values (${f.rule}, ${f.severity}, ${f.dedupKey}, ${f.entityType}, ${f.entityId}, ${f.title}, ${f.fingerprint}, ${JSON.stringify(f.detail)}::jsonb, ${n}::timestamptz, ${n}::timestamptz)
        on conflict (dedup_key) where status <> 'resolved' do update set
          severity = excluded.severity, title = excluded.title, fingerprint = excluded.fingerprint, detail = excluded.detail, last_seen_at = excluded.last_seen_at,
          occurrences = alerts.occurrences + 1, updated_at = now(),
          -- A higher severity is a new situation: back to open with the snooze and ack cleared. An expired snooze restores the ack, if any.
          status = case when ${raised} then 'open' when ${expired} then (case when alerts.acked_at is not null then 'acknowledged' else 'open' end) else alerts.status end,
          snoozed_until = case when ${raised} or ${expired} then null else alerts.snoozed_until end,
          acked_at = case when ${raised} then null else alerts.acked_at end,
          acked_by = case when ${raised} then null else alerts.acked_by end
        returning (xmax = 0) as inserted`);
      const row = res.rows[0] as { inserted: boolean } | undefined;
      if (row?.inserted) created++;
      else updated++;
    }
    // Only rules that ran to completion may auto-resolve: a failed or skipped rule says nothing about its alerts.
    const ranRules = JSON.stringify(run.ran);
    const res = await tx.execute(sql`
      update alerts set status = 'resolved', resolution = 'auto', resolved_at = ${n}::timestamptz, updated_at = now()
      where status <> 'resolved' and rule in (select jsonb_array_elements_text(${ranRules}::jsonb))
        and dedup_key not in (select jsonb_array_elements_text(${keys}::jsonb))
      returning id`);

    const next: EngineState = {
      lastRunAt: n,
      failedRules: run.failed,
      trialBalanceAt: run.ran.includes("trial_balance") ? n : (state.trialBalanceAt ?? null),
    };
    await tx.insert(settings).values({ key: ENGINE_STATE_KEY, value: next }).onConflictDoUpdate({ target: settings.key, set: { value: next, updatedAt: new Date() } });
    return { created, updated, autoResolved: res.rows.length, reopened, failedRules: run.failed, skippedRules: [...skip] };
  });
}
