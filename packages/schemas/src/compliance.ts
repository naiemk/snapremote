import { z } from "zod";
import { defineRoute } from "./index.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
/** Sent as the Idempotency-Key header over REST. Required. */
const idempotencyKey = z.string().min(8).max(128);
const minor = z.number().int().nonnegative().safe();
/** Amounts in minor units, per ISO currency code. */
const perCurrency = z.record(z.string().regex(/^[A-Z]{3}$/), minor);

/**
 * Limits are kept per currency (USD and EUR are edited in the limits form; a currency with no entry is uncapped). Updates one currency of `prev`:
 * the others are kept, a blank value clears that currency alone, and anything else must be a whole number of minor units (throws otherwise;
 * `label` names the field in the message). No FX: a cap is never converted between currencies.
 */
export function mergeCurrencyLimit(prev: Record<string, number> | undefined, currency: string, raw: string | null | undefined, label = "limit"): Record<string, number> {
  const rest = Object.fromEntries(Object.entries(prev ?? {}).filter(([cur]) => cur !== currency));
  const text = (raw ?? "").trim();
  if (!text) return rest;
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`${label}: whole number of cents`);
  return { ...rest, [currency]: n };
}

/** Parses a decimal amount in major units ("500", "500.5", "1,250.00") to minor units (2 decimals) without floats; null when malformed. */
export function majorToMinor(raw: string): number | null {
  const text = raw.trim();
  // Commas only as thousands groups ("1,000.50"); "1,5" and "500,50" are rejected rather than misread.
  if (!/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(text) && !/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.replace(/,/g, ""))!;
  const n = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0");
  return Number.isSafeInteger(n) ? n : null;
}

/** Minor units to a "500.00" string for form fields. */
export const minorToMajor = (minor: number | undefined): string => (minor === undefined ? "" : `${Math.trunc(minor / 100)}.${String(minor % 100).padStart(2, "0")}`);

/** Like {@link mergeCurrencyLimit} but the form value is a decimal in major units (500 means 500.00, stored as 50000). */
export function mergeCurrencyLimitMajor(prev: Record<string, number> | undefined, currency: string, raw: string | null | undefined, label = "limit"): Record<string, number> {
  const rest = Object.fromEntries(Object.entries(prev ?? {}).filter(([cur]) => cur !== currency));
  const text = (raw ?? "").trim();
  if (!text) return rest;
  const n = majorToMinor(text);
  if (n === null) throw new Error(`${label}: enter an amount like 500 or 500.00`);
  return { ...rest, [currency]: n };
}

/** USD-only form of {@link mergeCurrencyLimit}. */
export const mergeUsdLimit = (prev: Record<string, number> | undefined, raw: string | null | undefined, label = "limit"): Record<string, number> => mergeCurrencyLimit(prev, "USD", raw, label);

// ---- sanctions screening (cmp-01) -----------------------------------------------------------------------------
export const SCREENING_STATUSES = ["open", "cleared", "confirmed"] as const;
export const screeningStatusSchema = z.enum(SCREENING_STATUSES);
export type ScreeningStatus = z.infer<typeof screeningStatusSchema>;

export const screeningHitSchema = z.object({
  id: uuid,
  orderId: uuid,
  orderRef: z.string().nullable(),
  subjectType: z.enum(["buyer", "recipient"]),
  subjectName: z.string(),
  matchedName: z.string(),
  listName: z.string(),
  /** 0-100 similarity. */
  score: z.number().int().min(0).max(100),
  status: screeningStatusSchema,
  resolvedBy: z.string().nullable(),
  resolvedAt: iso.nullable(),
  resolutionNote: z.string().nullable(),
  createdAt: iso,
});
export type ScreeningHitDto = z.infer<typeof screeningHitSchema>;

export const listScreeningHitsRoute = defineRoute({
  name: "list_screening_hits",
  method: "GET",
  path: "/v1/admin/compliance/screening",
  input: z.object({ status: screeningStatusSchema.optional(), limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) }),
  output: z.object({ hits: z.array(screeningHitSchema) }),
  scope: "compliance:read",
});

export const heldOrderSchema = z.object({
  orderId: uuid,
  orderRef: z.string(),
  buyerId: uuid,
  buyerEmail: z.string(),
  totalMinor: z.number().int().nullable(),
  state: z.string(),
  currency: z.string(),
  createdAt: iso,
  openHitCount: z.number().int(),
});
export type HeldOrderDto = z.infer<typeof heldOrderSchema>;

export const listHeldOrdersRoute = defineRoute({
  name: "list_held_orders",
  method: "GET",
  path: "/v1/admin/compliance/held-orders",
  input: z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) }),
  output: z.object({ orders: z.array(heldOrderSchema) }),
  scope: "compliance:read",
});

export const resolveScreeningHitRoute = defineRoute({
  name: "resolve_screening_hit",
  method: "POST",
  path: "/v1/admin/compliance/screening/:id/resolve",
  input: z.object({
    id: uuid,
    /** cleared = false positive (the order is released once no hit remains); confirmed = a true match (the order stays on hold). */
    decision: z.enum(["cleared", "confirmed"]),
    note: z.string().trim().min(3).max(1000),
    idempotencyKey,
  }),
  output: z.object({ hit: screeningHitSchema, orderOnHold: z.boolean() }),
  scope: "compliance:review",
});

export const sanctionsEntrySchema = z.object({ name: z.string().trim().min(2).max(200), aliases: z.array(z.string().trim().min(2).max(200)).max(20).optional(), country: z.string().trim().length(2).toUpperCase().optional(), sourceRef: z.string().max(120).optional() });
export type SanctionsEntryInput = z.infer<typeof sanctionsEntrySchema>;

/** Splits CSV text into rows of cells; handles double-quoted cells (with "" escapes and embedded commas/newlines). */
function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

/**
 * Parses pasted or uploaded sanctions entries into the import route's `entries`. Accepts a JSON array (or `{ "entries": [...] }`) or CSV with the
 * columns name,aliases,country,sourceRef (header row optional; aliases separated by ";" or "|"). Throws a readable Error; the API still validates.
 */
export function parseSanctionsEntries(raw: string): SanctionsEntryInput[] {
  const text = raw.replace(/^\uFEFF/, "").trim();
  if (!text) throw new Error("No entries given");
  let candidates: unknown[];
  if (text.startsWith("[") || text.startsWith("{")) {
    let json: unknown;
    try { json = JSON.parse(text); } catch { throw new Error("Invalid JSON"); }
    const list = Array.isArray(json) ? json : (json as { entries?: unknown })?.entries;
    if (!Array.isArray(list)) throw new Error("JSON must be an array of entries or { entries: [...] }");
    candidates = list;
  } else {
    const rows = csvRows(text);
    if (rows[0] && rows[0][0]?.trim().toLowerCase() === "name") rows.shift();
    candidates = rows.map(([name, aliases, country, sourceRef]) => {
      const al = (aliases ?? "").split(/[;|]/).map((a) => a.trim()).filter(Boolean);
      return { name: (name ?? "").trim(), ...(al.length ? { aliases: al } : {}), ...((country ?? "").trim() ? { country: country!.trim() } : {}), ...((sourceRef ?? "").trim() ? { sourceRef: sourceRef!.trim() } : {}) };
    });
  }
  const parsed = z.array(sanctionsEntrySchema).min(1).max(5000).safeParse(candidates);
  if (!parsed.success) {
    const i = parsed.error.issues[0]!;
    throw new Error(`Entry ${typeof i.path[0] === "number" ? i.path[0] + 1 : "list"}: ${i.message}`);
  }
  return parsed.data;
}

export const importSanctionsListRoute = defineRoute({
  name: "import_sanctions_list",
  method: "POST",
  path: "/v1/admin/compliance/sanctions/import",
  input: z.object({
    listName: z.string().trim().min(2).max(60),
    /** Replace: the list's previous entries are deactivated. Defaults to false: a partial upload must not wipe a list. */
    replace: z.boolean().default(false),
    entries: z.array(sanctionsEntrySchema).min(1).max(5000),
    idempotencyKey,
  }),
  output: z.object({ listName: z.string(), imported: z.number().int(), deactivated: z.number().int() }),
  scope: "compliance:admin",
});

export const listSanctionsListsRoute = defineRoute({
  name: "list_sanctions_lists",
  method: "GET",
  path: "/v1/admin/compliance/sanctions",
  input: z.object({}),
  output: z.object({ lists: z.array(z.object({ listName: z.string(), active: z.number().int(), lastImportedAt: iso.nullable() })) }),
  scope: "compliance:read",
});

// ---- limits, attestation and restricted items (cmp-02) ---------------------------------------------------------
export const complianceSettingsSchema = z.object({
  /** Buyers must have accepted the current attestation before checkout. */
  requireAttestation: z.boolean(),
  /** Policy kinds whose current version a buyer must have accepted before an order is created (default terms, privacy, refunds). A kind with nothing published yet is skipped. The attestation is required iff requireAttestation is on. */
  requiredPolicyKinds: z.array(z.enum(["terms", "privacy", "refunds"])),
  /** Max order total per currency; a currency without an entry has no limit. */
  perOrderMinor: perCurrency,
  /** Rolling window for the per-period limits. */
  periodDays: z.number().int().min(1).max(365),
  /** Max total per buyer across non-cancelled orders in the window. */
  perBuyerPeriodMinor: perCurrency,
  /** Max total delivered to one recipient across non-cancelled orders in the window. */
  perRecipientPeriodMinor: perCurrency,
});
export type ComplianceSettings = z.infer<typeof complianceSettingsSchema>;

export const getComplianceSettingsRoute = defineRoute({
  name: "get_compliance_settings",
  method: "GET",
  path: "/v1/admin/compliance/settings",
  input: z.object({}),
  output: complianceSettingsSchema,
  scope: "compliance:read",
});

export const updateComplianceSettingsRoute = defineRoute({
  name: "update_compliance_settings",
  method: "PUT",
  path: "/v1/admin/compliance/settings",
  input: complianceSettingsSchema.extend({ requiredPolicyKinds: complianceSettingsSchema.shape.requiredPolicyKinds.optional(), reason: z.string().trim().min(3).max(500) }),
  output: complianceSettingsSchema,
  scope: "compliance:admin",
});

export const setProductRestrictedRoute = defineRoute({
  name: "set_product_restricted",
  method: "PUT",
  path: "/v1/admin/products/:id/restricted",
  input: z.object({ id: uuid, restricted: z.boolean(), reason: z.string().trim().min(3).max(500) }),
  output: z.object({ id: uuid, slug: z.string(), restricted: z.boolean() }),
  scope: "compliance:admin",
});

// ---- policies and acceptance (cmp-02, cmp-03) -------------------------------------------------------------------
export const POLICY_KINDS = ["terms", "privacy", "refunds", "attestation"] as const;
export const policyKindSchema = z.enum(POLICY_KINDS);
export type PolicyKind = z.infer<typeof policyKindSchema>;

export const policyVersionSchema = z.object({ kind: policyKindSchema, version: z.string(), summary: z.string().nullable(), effectiveAt: iso });
export type PolicyVersionDto = z.infer<typeof policyVersionSchema>;

export const listPoliciesRoute = defineRoute({
  name: "list_policies",
  method: "GET",
  path: "/v1/policies",
  input: z.object({}),
  output: z.object({ policies: z.array(policyVersionSchema) }),
  scope: "public",
});

export const policyAcceptanceSchema = z.object({ kind: policyKindSchema, version: z.string(), acceptedAt: iso });

export const acceptPoliciesRoute = defineRoute({
  name: "accept_policies",
  method: "POST",
  path: "/v1/policies/accept",
  input: z.object({ kinds: z.array(policyKindSchema).min(1).max(4), /** Must equal the current version, so a buyer never accepts text they were not shown. */ versions: z.partialRecord(policyKindSchema, z.string()).optional() }),
  output: z.object({ accepted: z.array(policyAcceptanceSchema) }),
  scope: "self",
});

export const listMyPolicyAcceptancesRoute = defineRoute({
  name: "list_my_policy_acceptances",
  method: "GET",
  path: "/v1/policies/mine",
  input: z.object({}),
  output: z.object({ accepted: z.array(policyAcceptanceSchema), outstanding: z.array(policyKindSchema) }),
  scope: "self",
});

export const publishPolicyVersionRoute = defineRoute({
  name: "publish_policy_version",
  method: "POST",
  path: "/v1/admin/policies",
  input: z.object({ kind: policyKindSchema, version: z.string().trim().min(1).max(40), summary: z.string().trim().max(500).optional(), effectiveAt: iso.optional(), idempotencyKey }),
  output: policyVersionSchema,
  scope: "compliance:admin",
});

// ---- live payments gate (cmp-04) ---------------------------------------------------------------------------------
export const GATE_CHECKLIST = ["counselOpinion", "processorAccount", "trademarkCheck", "fulfillerTerms"] as const;
export const gateChecklistSchema = z.object({
  counselOpinion: z.boolean(),
  processorAccount: z.boolean(),
  trademarkCheck: z.boolean(),
  fulfillerTerms: z.boolean(),
});
export type GateChecklist = z.infer<typeof gateChecklistSchema>;

export const liveModeSchema = z.object({
  liveMode: z.boolean(),
  checklist: gateChecklistSchema,
  changedAt: iso.nullable(),
  changedBy: z.string().nullable(),
  reason: z.string().nullable(),
});
export type LiveModeDto = z.infer<typeof liveModeSchema>;

export const getLiveModeRoute = defineRoute({
  name: "get_live_mode",
  method: "GET",
  path: "/v1/admin/payments/live-mode",
  input: z.object({}),
  output: liveModeSchema,
  scope: "payments:read",
});

export const setLiveModeRoute = defineRoute({
  name: "set_live_mode",
  method: "PUT",
  path: "/v1/admin/payments/live-mode",
  input: z.object({
    liveMode: z.boolean(),
    /** Gate checklist (docs/08); opening the gate needs every item true. */
    checklist: gateChecklistSchema.optional(),
    reason: z.string().trim().min(3).max(500),
  }),
  output: liveModeSchema,
  scope: "payments:admin",
});
