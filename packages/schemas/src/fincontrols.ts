import { z } from "zod";
import { currencySchema } from "./commerce.js";
import { defineRoute } from "./index.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Sent as the Idempotency-Key header over REST. Required. */
const idempotencyKey = z.string().min(8).max(128);

// ---- reconciliation (docs/07 section 7) ----------------------------------------------------------------------------
export const RECONCILIATION_CHECKS = ["wallet_vs_ledger", "wallet_buyer_sums", "processor_vs_ledger", "trial_balance"] as const;
export const reconciliationCheckNameSchema = z.enum(RECONCILIATION_CHECKS);

export const reconciliationCheckSchema = z.object({
  check: reconciliationCheckNameSchema,
  currency: currencySchema,
  /** The side that should be right (ledger, or the sum of wallet transactions). */
  expectedMinor: z.number().int().safe(),
  actualMinor: z.number().int().safe(),
  /** actual - expected. */
  diffMinor: z.number().int().safe(),
  /** True unless the check found a mismatch (a skipped check is ok). */
  ok: z.boolean(),
  /** "skipped" when the data source is not available (e.g. no real processor adapter is installed). */
  status: z.enum(["ok", "mismatch", "skipped"]),
  detail: z.record(z.string(), z.unknown()),
});
export type ReconciliationCheck = z.infer<typeof reconciliationCheckSchema>;

export const reconciliationRunSchema = z.object({
  id: uuid,
  status: z.enum(["ok", "mismatch"]),
  trigger: z.enum(["cron", "manual"]),
  mismatches: z.number().int(),
  checks: z.array(reconciliationCheckSchema),
  createdAt: iso,
});
export type ReconciliationRun = z.infer<typeof reconciliationRunSchema>;

export const runReconciliationRoute = defineRoute({
  name: "run_reconciliation",
  method: "POST",
  path: "/v1/ledger/reconciliation/runs",
  input: z.object({ idempotencyKey }),
  output: z.object({ run: reconciliationRunSchema, replayed: z.boolean() }),
  scope: "ledger:write",
});

export const listReconciliationRunsRoute = defineRoute({
  name: "list_reconciliation_runs",
  method: "GET",
  path: "/v1/ledger/reconciliation/runs",
  input: z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), offset: z.coerce.number().int().min(0).default(0) }),
  output: z.object({ runs: z.array(reconciliationRunSchema.omit({ checks: true })) }),
  scope: "ledger:read",
});

export const getReconciliationRunRoute = defineRoute({
  name: "get_reconciliation_run",
  method: "GET",
  path: "/v1/ledger/reconciliation/runs/:id",
  input: z.object({ id: uuid }),
  output: reconciliationRunSchema,
  scope: "ledger:read",
});

// ---- period close ------------------------------------------------------------------------------------------------
export const closedPeriodSchema = z.object({ id: uuid, periodEnd: day, note: z.string().nullable(), closedBy: uuid, createdAt: iso });
export type ClosedPeriod = z.infer<typeof closedPeriodSchema>;

/** Human staff only (ledger:close). Locks journal entries dated on or before periodEnd (UTC date); corrections post in the open period. */
export const closePeriodRoute = defineRoute({
  name: "close_period",
  method: "POST",
  path: "/v1/ledger/periods/close",
  input: z.object({ periodEnd: day, note: z.string().max(500).optional(), idempotencyKey }),
  output: z.object({ period: closedPeriodSchema, replayed: z.boolean() }),
  scope: "ledger:close",
});

export const listClosedPeriodsRoute = defineRoute({
  name: "list_closed_periods",
  method: "GET",
  path: "/v1/ledger/periods",
  input: z.object({}),
  output: z.object({ periods: z.array(closedPeriodSchema) }),
  scope: "ledger:read",
});

// ---- manual journal entries --------------------------------------------------------------------------------------
export const manualEntryLineSchema = z
  .object({ account: z.string().regex(/^\d{4}$/), debitMinor: z.number().int().safe().positive().optional(), creditMinor: z.number().int().safe().positive().optional() })
  .refine((l) => (l.debitMinor === undefined) !== (l.creditMinor === undefined), "A line has exactly one of debitMinor and creditMinor");

export const manualEntrySchema = z.object({
  id: uuid,
  state: z.enum(["pending", "posted", "rejected"]),
  currency: currencySchema,
  memo: z.string(),
  lines: z.array(z.object({ account: z.string(), debitMinor: z.number().int().safe().optional(), creditMinor: z.number().int().safe().optional() })),
  totalMinor: z.number().int().safe(),
  proposedBy: uuid,
  /** The human accountable for the proposer (the user, or the creator of the token chain). The approver must differ from it. */
  proposedByUser: uuid,
  approvedBy: uuid.nullable(),
  rejectedBy: uuid.nullable(),
  journalEntryId: uuid.nullable(),
  createdAt: iso,
  decidedAt: iso.nullable(),
});
export type ManualEntry = z.infer<typeof manualEntrySchema>;

/** Human entries within the threshold (setting finance.manual_entry_threshold, default 1000.00 USD, counted with the owner's other entries of the last 24h) post immediately; agent (token) entries and larger ones wait for a second finance user. */
export const proposeManualEntryRoute = defineRoute({
  name: "propose_manual_entry",
  method: "POST",
  path: "/v1/ledger/manual-entries",
  input: z.object({ currency: currencySchema, memo: z.string().min(3).max(500), lines: z.array(manualEntryLineSchema).min(2).max(50), idempotencyKey }),
  output: z.object({ entry: manualEntrySchema, replayed: z.boolean() }),
  scope: "ledger:write",
});

/** Human staff only (ledger:approve). The approver must differ from the proposer. */
export const approveManualEntryRoute = defineRoute({
  name: "approve_manual_entry",
  method: "POST",
  path: "/v1/ledger/manual-entries/:id/approve",
  input: z.object({ id: uuid, idempotencyKey }),
  output: z.object({ entry: manualEntrySchema, replayed: z.boolean() }),
  scope: "ledger:approve",
});

/** Human staff only (ledger:approve). Pending to rejected; the decider must differ from the proposer's human owner. */
export const rejectManualEntryRoute = defineRoute({
  name: "reject_manual_entry",
  method: "POST",
  path: "/v1/ledger/manual-entries/:id/reject",
  input: z.object({ id: uuid, idempotencyKey }),
  output: z.object({ entry: manualEntrySchema, replayed: z.boolean() }),
  scope: "ledger:approve",
});

export const listManualEntriesRoute = defineRoute({
  name: "list_manual_entries",
  method: "GET",
  path: "/v1/ledger/manual-entries",
  input: z.object({ state: z.enum(["pending", "posted", "rejected"]).optional(), limit: z.coerce.number().int().min(1).max(100).default(30), offset: z.coerce.number().int().min(0).default(0) }),
  output: z.object({ entries: z.array(manualEntrySchema) }),
  scope: "ledger:read",
});
