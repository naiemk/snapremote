import { z } from "zod";
import { orderStateSchema } from "./commerce.js";
import { defineRoute } from "./index.js";

const uuid = z.string().uuid();
const iso = z.string().datetime();
const minor = z.number().int().nonnegative();
const page = { limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) };
/** Sent as the Idempotency-Key header over REST. Required. */
const idempotencyKey = z.string().min(8).max(128);

export const CARE_CATEGORIES = ["wrong_item", "damaged", "missing", "late", "quality", "other"] as const;
export const careCategorySchema = z.enum(CARE_CATEGORIES);
export const CARE_STATUSES = ["open", "in_progress", "resolved"] as const;
export const careStatusSchema = z.enum(CARE_STATUSES);
export const CARE_RESOLUTIONS = ["refund", "no_action", "other"] as const;
export const careResolutionSchema = z.enum(CARE_RESOLUTIONS);

/** Non-admin cap on the cumulative support credits per order, in MAJOR units per currency (about 100 USD). Admin is uncapped. */
export const CARE_REFUND_CAP_MAJOR: Readonly<Record<string, number>> = { USD: 100, EUR: 100, CAD: 130, SEK: 1000, AED: 365, TRY: 3500, IRR: 100_000_000 };

/** Evidence is a list of https photo URLs (uploaded through the media service). */
const attachmentsSchema = z.array(z.string().url().max(500).regex(/^https:\/\//, "Evidence must be an https URL")).max(5);

export const careMessageSchema = z.object({
  id: uuid,
  authorKind: z.enum(["buyer", "staff"]),
  body: z.string(),
  attachments: z.array(z.string()),
  internal: z.boolean(),
  createdAt: iso,
});
export type CareMessage = z.infer<typeof careMessageSchema>;

export const careIssueSchema = z.object({
  id: uuid,
  ref: z.string(),
  orderId: uuid,
  orderRef: z.string(),
  deliveryId: uuid.nullable(),
  deliveryRef: z.string().nullable(),
  orderItemId: uuid.nullable(),
  category: careCategorySchema,
  status: careStatusSchema,
  subject: z.string(),
  resolution: careResolutionSchema.nullable(),
  resolvedAt: iso.nullable(),
  createdAt: iso,
  updatedAt: iso,
});
export type CareIssue = z.infer<typeof careIssueSchema>;

/** What the buyer sees: no internal notes, no staff identities. */
export const buyerCareIssueSchema = careIssueSchema.extend({ messages: z.array(careMessageSchema) });
export type BuyerCareIssue = z.infer<typeof buyerCareIssueSchema>;

export const opsCareIssueSummarySchema = careIssueSchema.extend({
  userId: uuid,
  assigneeId: uuid.nullable(),
});
export type OpsCareIssueSummary = z.infer<typeof opsCareIssueSummarySchema>;

export const opsCareIssueSchema = opsCareIssueSummarySchema.extend({
  buyer: z.object({ id: uuid, name: z.string().nullable(), email: z.string() }),
  resolutionNote: z.string().nullable(),
  refundId: uuid.nullable(),
  resolvedBy: uuid.nullable(),
  order: z.object({ id: uuid, ref: z.string(), state: orderStateSchema, currency: z.string(), totalMinor: minor, refundableMinor: minor }),
  item: z.object({ id: uuid, name: z.record(z.string(), z.string()), qty: z.number().int(), lineTotalMinor: minor }).nullable(),
  /** Photo-of-delivery evidence for the delivery, when one was recorded (media id; ops fetches it through the media service). */
  proofOfDelivery: z.object({ photoMediaId: uuid, recipientName: z.string().nullable(), signedAt: iso }).nullable(),
  messages: z.array(careMessageSchema),
});
export type OpsCareIssue = z.infer<typeof opsCareIssueSchema>;

// ---- buyer routes (own issues only) -------------------------------------------------------------------
export const createCareIssueRoute = defineRoute({
  name: "create_care_issue",
  method: "POST",
  path: "/v1/care/issues",
  input: z.object({
    orderId: uuid,
    deliveryId: uuid.optional(),
    orderItemId: uuid.optional(),
    category: careCategorySchema,
    message: z.string().min(3).max(2000),
    attachments: attachmentsSchema.default([]),
    idempotencyKey,
  }),
  output: z.object({ issue: buyerCareIssueSchema, replayed: z.boolean() }),
  scope: "self",
});
export const listMyCareIssuesRoute = defineRoute({
  name: "list_my_care_issues",
  method: "GET",
  path: "/v1/care/issues",
  input: z.object({ ...page }),
  output: z.object({ issues: z.array(careIssueSchema) }),
  scope: "self",
});
export const getMyCareIssueRoute = defineRoute({ name: "get_my_care_issue", method: "GET", path: "/v1/care/issues/:id", input: z.object({ id: uuid }), output: buyerCareIssueSchema, scope: "self" });
export const replyMyCareIssueRoute = defineRoute({
  name: "reply_my_care_issue",
  method: "POST",
  path: "/v1/care/issues/:id/messages",
  input: z.object({ id: uuid, message: z.string().min(1).max(2000), attachments: attachmentsSchema.default([]), idempotencyKey }),
  output: buyerCareIssueSchema.extend({ replayed: z.boolean() }),
  scope: "self",
});

// ---- ops / admin routes ---------------------------------------------------------------------------------
export const listOpsCareIssuesRoute = defineRoute({
  name: "list_ops_care_issues",
  method: "GET",
  path: "/v1/ops/care/issues",
  input: z.object({
    status: careStatusSchema.optional(),
    category: careCategorySchema.optional(),
    userId: uuid.optional(),
    orderId: uuid.optional(),
    assigneeId: uuid.optional(),
    ...page,
  }),
  output: z.object({ issues: z.array(opsCareIssueSummarySchema) }),
  scope: "care:read",
});
export const getOpsCareIssueRoute = defineRoute({ name: "get_ops_care_issue", method: "GET", path: "/v1/ops/care/issues/:id", input: z.object({ id: uuid }), output: opsCareIssueSchema, scope: "care:read" });
export const triageCareIssueRoute = defineRoute({
  name: "triage_care_issue",
  method: "POST",
  path: "/v1/ops/care/issues/:id/triage",
  input: z.object({
    id: uuid,
    status: z.enum(["open", "in_progress"]).optional(),
    /** Staff user id, or null to unassign. */
    assigneeId: uuid.nullable().optional(),
    category: careCategorySchema.optional(),
    idempotencyKey,
  }),
  output: opsCareIssueSchema,
  scope: "care:write",
});
export const replyCareIssueRoute = defineRoute({
  name: "reply_care_issue",
  method: "POST",
  path: "/v1/ops/care/issues/:id/reply",
  input: z.object({
    id: uuid,
    body: z.string().min(1).max(4000),
    /** An internal note is visible to staff only. */
    internal: z.boolean().default(false),
    attachments: attachmentsSchema.default([]),
    idempotencyKey,
  }),
  output: opsCareIssueSchema.extend({ replayed: z.boolean() }),
  scope: "care:write",
});
export const resolveCareIssueRoute = defineRoute({
  name: "resolve_care_issue",
  method: "POST",
  path: "/v1/ops/care/issues/:id/resolve",
  input: z.object({
    id: uuid,
    resolution: careResolutionSchema,
    /** Credit to the buyer's original payment, through the refund service. Required (and only allowed) for resolution=refund. */
    amountMinor: z.number().int().positive().optional(),
    note: z.string().min(3).max(1000),
    /** Message sent to the buyer with the resolution. */
    buyerMessage: z.string().min(1).max(2000).optional(),
    idempotencyKey,
  }),
  output: z.object({ issue: opsCareIssueSchema, refund: z.object({ id: uuid, state: z.enum(["pending", "succeeded", "failed"]), amountMinor: minor }).nullable(), replayed: z.boolean() }),
  scope: "care:write",
});

export const careMacroSchema = z.object({ id: z.string(), title: z.record(z.string(), z.string()), body: z.record(z.string(), z.string()) });
export type CareMacro = z.infer<typeof careMacroSchema>;
/** Canned replies in English and Persian (v1). */
export const CARE_MACROS: readonly CareMacro[] = [
  {
    id: "need_info",
    title: { en: "Need more info", fa: "نیاز به اطلاعات بیشتر" },
    body: { en: "Hi, thanks for reaching out. Could you send a photo of the item and the packaging so we can look into this?", fa: "سلام، از پیام شما سپاسگزاریم. لطفا یک عکس از کالا و بسته‌بندی بفرستید تا بررسی کنیم." },
  },
  {
    id: "credit_issued",
    title: { en: "Credit issued", fa: "بازپرداخت انجام شد" },
    body: { en: "We are sorry about this. We have refunded the amount to your original payment method. It can take a few days to show up.", fa: "بابت این مشکل متاسفیم. مبلغ به روش پرداخت اولیه شما بازگردانده شد و ممکن است چند روز طول بکشد." },
  },
  {
    id: "on_track",
    title: { en: "Delivery on track", fa: "ارسال طبق برنامه است" },
    body: { en: "Your delivery is on track. We will send the photo proof as soon as it is delivered.", fa: "ارسال شما طبق برنامه در جریان است. پس از تحویل، عکس تحویل را برایتان می‌فرستیم." },
  },
  {
    id: "no_action",
    title: { en: "Closing, no action", fa: "بستن بدون اقدام" },
    body: { en: "We reviewed your request and the order was delivered as described, so we are closing this. Reply if you disagree.", fa: "درخواست شما را بررسی کردیم و سفارش مطابق توضیحات تحویل شده است، بنابراین آن را می‌بندیم. در صورت مخالفت پاسخ دهید." },
  },
];
export const listCareMacrosRoute = defineRoute({ name: "list_care_macros", method: "GET", path: "/v1/ops/care/macros", input: z.object({}), output: z.object({ macros: z.array(careMacroSchema) }), scope: "care:read" });

// ---- customer 360 ---------------------------------------------------------------------------------------
export const customerSummarySchema = z.object({ id: uuid, name: z.string().nullable(), email: z.string(), locale: z.string(), createdAt: iso });
export const listCustomersRoute = defineRoute({
  name: "list_customers",
  method: "GET",
  path: "/v1/ops/customers",
  input: z.object({ q: z.string().min(2).max(100).optional(), ...page }),
  output: z.object({ customers: z.array(customerSummarySchema) }),
  scope: "customers:read",
});
export const customer360Schema = z.object({
  customer: customerSummarySchema,
  stats: z.object({
    orderCount: z.number().int(),
    openIssues: z.number().int(),
    /** One row per currency: totals are never summed across currencies. */
    totals: z.array(z.object({ currency: z.string(), orderCount: z.number().int(), lifetimeMinor: minor, refundedMinor: minor })),
  }),
  orders: z.array(z.object({ id: uuid, ref: z.string(), state: orderStateSchema, currency: z.string(), totalMinor: minor, createdAt: iso })),
  recipients: z.array(z.object({ id: uuid, name: z.string(), countryCode: z.string() })),
  issues: z.array(opsCareIssueSummarySchema),
});
export type Customer360 = z.infer<typeof customer360Schema>;
export const getCustomer360Route = defineRoute({ name: "get_customer_360", method: "GET", path: "/v1/ops/customers/:id", input: z.object({ id: uuid }), output: customer360Schema, scope: "customers:read" });
