import {
  approveManualEntryRoute,
  closePeriodRoute,
  getReconciliationRunRoute,
  listClosedPeriodsRoute,
  listManualEntriesRoute,
  listReconciliationRunsRoute,
  proposeManualEntryRoute,
  rejectManualEntryRoute,
  runReconciliationRoute,
} from "@snapremote/schemas";
import { closedPeriods, manualEntries, reconciliationRuns, type Db } from "@snapremote/db";
import { and, desc, eq } from "drizzle-orm";
import { evaluateAlerts } from "../alerts/engine.js";
import { ApiError } from "../errors.js";
import { approveManualEntry, closePeriod, manualDto, periodDto, proposeManualEntry, rejectManualEntry } from "../finance/controls.js";
import { runDto, runReconciliation } from "../finance/reconcile.js";
import { implement, type RouteImpl } from "../registry.js";

export const finControlRouteImpls: RouteImpl[] = [
  implement(runReconciliationRoute, {
    tags: ["ledger"],
    handler: async ({ db, principal, input }) => {
      // manual audit: the pool, not a transaction, so the run commits before the alerts engine reads it.
      const pool = db as unknown as Db;
      const { run, replayed } = await runReconciliation(pool, { trigger: "manual", actor: principal, idempotencyKey: input.idempotencyKey });
      if (!replayed) await evaluateAlerts(pool, { force: true });
      return { run: runDto(run), replayed };
    },
    audit: { manual: true, action: "ledger.reconciliation_run", entityType: "reconciliation_run", entityId: () => null }, // runReconciliation writes the audit row in its own transaction
  }),

  implement(listReconciliationRunsRoute, {
    tags: ["ledger"],
    handler: async ({ db, input }) => {
      const rows = await db.select().from(reconciliationRuns).orderBy(desc(reconciliationRuns.createdAt)).limit(input.limit).offset(input.offset);
      return { runs: rows.map((r) => ({ ...runDto(r), checks: undefined })) };
    },
  }),

  implement(getReconciliationRunRoute, {
    tags: ["ledger"],
    handler: async ({ db, input }) => {
      const [r] = await db.select().from(reconciliationRuns).where(eq(reconciliationRuns.id, input.id)).limit(1);
      if (!r) throw new ApiError(404, "not_found", "Reconciliation run not found");
      return runDto(r);
    },
  }),

  implement(closePeriodRoute, {
    tags: ["ledger"],
    handler: async ({ db, principal, input }) => {
      const r = await closePeriod(db, { periodEnd: input.periodEnd, ...(input.note ? { note: input.note } : {}), actor: principal!, idempotencyKey: input.idempotencyKey });
      return { period: periodDto(r.period), replayed: r.replayed };
    },
    audit: { action: "ledger.period_close", entityType: "closed_period", entityId: (_i, o) => o.period.id, skip: (_b, o) => o.replayed },
  }),

  implement(listClosedPeriodsRoute, {
    tags: ["ledger"],
    handler: async ({ db }) => ({ periods: (await db.select().from(closedPeriods).orderBy(desc(closedPeriods.periodEnd))).map(periodDto) }),
  }),

  implement(proposeManualEntryRoute, {
    tags: ["ledger"],
    handler: async ({ db, principal, input }) => {
      const r = await proposeManualEntry(db, { currency: input.currency, memo: input.memo, lines: input.lines, actor: principal!, idempotencyKey: input.idempotencyKey });
      return { entry: manualDto(r.row), replayed: r.replayed };
    },
    audit: { action: "ledger.manual_entry_propose", entityType: "manual_entry", entityId: (_i, o) => o.entry.id, skip: (_b, o) => o.replayed },
  }),

  implement(approveManualEntryRoute, {
    tags: ["ledger"],
    handler: async ({ db, principal, input }) => {
      const r = await approveManualEntry(db, { id: input.id, actor: principal! });
      return { entry: manualDto(r.row), replayed: r.replayed };
    },
    audit: { action: "ledger.manual_entry_approve", entityType: "manual_entry", entityId: (i) => i.id, skip: (_b, o) => o.replayed },
  }),

  implement(rejectManualEntryRoute, {
    tags: ["ledger"],
    handler: async ({ db, principal, input }) => {
      const r = await rejectManualEntry(db, { id: input.id, actor: principal! });
      return { entry: manualDto(r.row), replayed: r.replayed };
    },
    audit: { action: "ledger.manual_entry_reject", entityType: "manual_entry", entityId: (i) => i.id, skip: (_b, o) => o.replayed },
  }),

  implement(listManualEntriesRoute, {
    tags: ["ledger"],
    handler: async ({ db, input }) => {
      const rows = await db.select().from(manualEntries).where(input.state ? and(eq(manualEntries.state, input.state)) : undefined).orderBy(desc(manualEntries.createdAt)).limit(input.limit).offset(input.offset);
      return { entries: rows.map(manualDto) };
    },
  }),
];
