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
  detail: Record<string, unknown>;
}

export interface EvaluationResult {
  created: number;
  updated: number;
  autoResolved: number;
  reopened: number;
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
      where o.state in ('paid', 'in_progress')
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
    detail: { deliveryRef: r.delivery_ref, orderRef: r.order_ref, state: r.state, overdueMinutes: Number(r.overdue_min) },
  }));
}

/** A refund that is superseded by a later non-failed retry (same payment, amount and care issue) is not stuck. */
const superseded = sql`exists (select 1 from refunds r2 where r2.id <> r.id and r2.state <> 'failed' and r2.payment_id = r.payment_id
  and r2.amount_minor = r.amount_minor and r2.created_at >= r.created_at and r2.care_issue_id is not distinct from r.care_issue_id)`;

async function refundStuck(db: Conn, now: string, t: AlertThresholds): Promise<Finding[]> {
  const rows = await rowsOf<{ id: string; state: string; order_ref: string; amount: string; currency: string; age_min: string }>(
    db,
    sql`select r.id, r.state::text as state, o.ref as order_ref, r.amount_minor::text as amount, r.currency::text as currency,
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
    detail: { orderRef: r.order_ref, state: r.state, amountMinor: r.amount, currency: r.currency, ageMinutes: Number(r.age_min) },
  }));
}

/** A support credit that failed after its issue was already marked resolved: the buyer was told they were credited. */
async function careRefundFailed(db: Conn): Promise<Finding[]> {
  const rows = await rowsOf<{ id: string; issue_ref: string; issue_id: string; order_ref: string; amount: string; currency: string }>(
    db,
    sql`select r.id, c.ref as issue_ref, c.id as issue_id, o.ref as order_ref, r.amount_minor::text as amount, r.currency::text as currency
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
    detail: { issueId: r.issue_id, issueRef: r.issue_ref, orderRef: r.order_ref, amountMinor: r.amount, currency: r.currency },
  }));
}

/** Money was captured but the order cannot take it (closed or never confirmed) and it has not been refunded. */
async function paymentOrphan(db: Conn, now: string, t: AlertThresholds): Promise<Finding[]> {
  const rows = await rowsOf<{ id: string; order_ref: string; order_state: string; amount: string; currency: string; open: string; age_min: string }>(
    db,
    sql`select p.id, o.ref as order_ref, o.state::text as order_state, p.amount_minor::text as amount, p.currency::text as currency,
        (p.amount_minor - coalesce((select sum(r.amount_minor) from refunds r where r.payment_id = p.id and r.state <> 'failed'), 0))::text as open,
        floor(extract(epoch from (${now}::timestamptz - p.captured_at)) / 60)::text as age_min
      from payments p join orders o on o.id = p.order_id
      where o.state in ('draft', 'awaiting_payment', 'expired', 'cancelled')
        and p.captured_at + make_interval(mins => ${t.orphanPaymentMinutes}) < ${now}::timestamptz
        and p.amount_minor > coalesce((select sum(r.amount_minor) from refunds r where r.payment_id = p.id and r.state <> 'failed'), 0)`,
  );
  return rows.map((r) => ({
    rule: "payment_orphan",
    severity: "critical",
    dedupKey: `payment_orphan:${r.id}`,
    entityType: "payment",
    entityId: r.id,
    title: `Payment of ${r.amount} ${r.currency} captured on ${r.order_state} order ${r.order_ref}; ${r.open} still unrefunded`,
    detail: { orderRef: r.order_ref, orderState: r.order_state, amountMinor: r.amount, unrefundedMinor: r.open, currency: r.currency, ageMinutes: Number(r.age_min) },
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
    detail: { issueRef: r.ref, status: r.status, category: r.category, ageHours: Number(r.age_h) },
  }));
}

export const EVALUATED_RULES: readonly AlertRule[] = ["order_stuck", "refund_stuck", "care_refund_failed", "payment_orphan", "trial_balance", "care_open_too_long"];

/** Pure read: every condition that currently holds. */
export async function findAlerts(db: Conn, now: Date, t: AlertThresholds): Promise<Finding[]> {
  const n = now.toISOString();
  const all = await Promise.all([orderStuck(db, n, t), refundStuck(db, n, t), careRefundFailed(db), paymentOrphan(db, n, t), trialBalance(db, t), careOpenTooLong(db, n, t)]);
  return all.flat();
}

/**
 * Upserts one alert per dedup key, wakes expired snoozes and resolves (auto) the open alerts whose condition has cleared.
 * Serialised by an advisory lock so overlapping runs (cron plus a manual run) cannot interleave.
 */
export async function evaluateAlerts(db: Db, opts: { now?: Date } = {}): Promise<EvaluationResult> {
  const now = opts.now ?? new Date();
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${LOCK_KEY}))`);
    const thresholds = await loadThresholds(tx);
    const findings = await findAlerts(tx, now, thresholds);
    const n = now.toISOString();
    let created = 0;
    let updated = 0;
    // Snoozes that expired while the condition still holds are reopened by the upsert below.
    const [wake] = (await tx.execute(sql`select count(*)::int as n from alerts where status = 'snoozed' and snoozed_until <= ${n}::timestamptz
      and dedup_key in (select jsonb_array_elements_text(${JSON.stringify(findings.map((f) => f.dedupKey))}::jsonb))`)).rows as { n: number }[];
    const reopened = wake?.n ?? 0;
    for (const f of findings) {
      const res = await tx.execute(sql`
        insert into alerts (rule, severity, dedup_key, entity_type, entity_id, title, detail, first_seen_at, last_seen_at)
        values (${f.rule}, ${f.severity}, ${f.dedupKey}, ${f.entityType}, ${f.entityId}, ${f.title}, ${JSON.stringify(f.detail)}::jsonb, ${n}::timestamptz, ${n}::timestamptz)
        on conflict (dedup_key) where status <> 'resolved' do update set
          severity = excluded.severity, title = excluded.title, detail = excluded.detail, last_seen_at = excluded.last_seen_at,
          occurrences = alerts.occurrences + 1, updated_at = now(),
          status = case when alerts.status = 'snoozed' and alerts.snoozed_until <= excluded.last_seen_at then 'open' else alerts.status end,
          snoozed_until = case when alerts.status = 'snoozed' and alerts.snoozed_until <= excluded.last_seen_at then null else alerts.snoozed_until end
        returning (xmax = 0) as inserted`);
      const row = res.rows[0] as { inserted: boolean } | undefined;
      if (row?.inserted) created++;
      else updated++;
    }
    const keys = JSON.stringify(findings.map((f) => f.dedupKey));
    const rules = JSON.stringify(EVALUATED_RULES);
    const res = await tx.execute(sql`
      update alerts set status = 'resolved', resolution = 'auto', resolved_at = ${n}::timestamptz, updated_at = now()
      where status <> 'resolved' and rule in (select jsonb_array_elements_text(${rules}::jsonb))
        and dedup_key not in (select jsonb_array_elements_text(${keys}::jsonb))
      returning id`);
    return { created, updated, autoResolved: res.rows.length, reopened };
  });
}
