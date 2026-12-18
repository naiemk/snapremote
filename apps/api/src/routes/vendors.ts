import {
  captureReceiptRoute,
  createVendorRoute,
  draftVendorMessageRoute,
  getReceiptRoute,
  listFulfillmentAttemptsRoute,
  listVendorsRoute,
  placeWithVendorRoute,
  suggestVendorRoute,
  updateVendorRoute,
  type FulfillmentAttemptDto,
  type ReceiptDto,
  type VendorDto,
} from "@snapremote/schemas";
import { deliveries, deliveryWindows, fulfillmentAttempts, fulfillmentTasks, media, orderItems, orders, receiptCaptures, receiptLines, serviceAreas, settings, vendors } from "@snapremote/db";
import { divRoundHalfEven, exponent, money } from "@snapremote/money";
import { and, asc, desc, eq } from "drizzle-orm";
import type { DbExec } from "../audit.js";
import { ApiError } from "../errors.js";
import { postJournal } from "../ledger/post.js";
import { receiptCogsEntry } from "../ledger/rules.js";
import { transitionDelivery, type Tx } from "../orders/machine.js";
import { implement, type RouteImpl } from "../registry.js";
import { num } from "./payments.js";
import { assertClaimHolder } from "./fulfillment.js";

type VendorRow = typeof vendors.$inferSelect;
const vendorDto = (v: VendorRow): VendorDto => ({
  id: v.id,
  name: v.name,
  kind: v.kind,
  countryCode: v.countryCode as VendorDto["countryCode"],
  notes: v.notes,
  active: v.active,
  contactName: v.contactName,
  contactHandle: v.contactHandle,
  channel: v.channel as VendorDto["channel"],
  areaSlugs: v.areaSlugs,
  deliveryFeeIrrMinor: v.deliveryFeeIrrMinor === null ? null : num(v.deliveryFeeIrrMinor),
  reliabilityScore: v.reliabilityScore,
  createdAt: v.createdAt.toISOString(),
});

async function getDelivery(db: DbExec, id: string) {
  const [d] = await db.select().from(deliveries).where(eq(deliveries.id, id)).limit(1);
  if (!d) throw new ApiError(404, "not_found", "Delivery not found");
  return d;
}

async function latestTask(db: DbExec, deliveryId: string) {
  const [t] = await db.select().from(fulfillmentTasks).where(eq(fulfillmentTasks.deliveryId, deliveryId)).orderBy(desc(fulfillmentTasks.attempt)).limit(1);
  if (!t) throw new ApiError(409, "no_task", "Delivery has no fulfilment task");
  return t;
}

async function itemsOf(db: DbExec, deliveryId: string) {
  return db.select().from(orderItems).where(eq(orderItems.deliveryId, deliveryId)).orderBy(asc(orderItems.createdAt), asc(orderItems.id));
}

/** Sum of est_cost * qty in IRR; null when any item has no estimate (an incomplete estimate would understate it). */
function estimateOf(items: (typeof orderItems.$inferSelect)[]): bigint | null {
  let total = 0n;
  for (const i of items) {
    if (i.estCostIrrMinor === null) return null;
    total += i.estCostIrrMinor * BigInt(i.qty);
  }
  return items.length ? total : null;
}

const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const fa = (s: string | number | bigint) => String(s).replace(/\d/g, (d) => FA_DIGITS[Number(d)]!);
const irrFa = (n: bigint) => fa(n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, "٬"));

/** Copy-ready order text for the vendor. Always Persian, whatever the UI language. */
async function buildVendorMessage(db: DbExec, deliveryId: string): Promise<{ text: string; expected: bigint | null; count: number }> {
  const d = await getDelivery(db, deliveryId);
  const items = await itemsOf(db, deliveryId);
  const snap = d.addressSnapshot as { recipient?: { name?: string; phone?: string }; address?: { fields?: Record<string, unknown> } };
  const [w] = d.windowId ? await db.select({ label: deliveryWindows.label, s: deliveryWindows.startsAt, e: deliveryWindows.endsAt }).from(deliveryWindows).where(eq(deliveryWindows.id, d.windowId)).limit(1) : [];
  const lines = items.map((i, n) => {
    const nm = i.nameSnapshot as Record<string, string>;
    return `${fa(n + 1)}. ${nm.fa ?? nm.en ?? Object.values(nm)[0] ?? "-"} - ${fa(i.qty)} ${i.unit}`;
  });
  const addr = Object.values(snap.address?.fields ?? {}).filter((v) => typeof v === "string" && v.trim()).join("، ");
  const expected = estimateOf(items);
  const text = [
    "سلام، سفارش زیر را لطفاً آماده کنید:",
    "",
    ...lines,
    "",
    `شماره سفارش: ${d.ref}`,
    `تاریخ تحویل: ${fa(d.deliveryDate)}${w ? ` (ساعت ${fa(w.s.slice(0, 5))} تا ${fa(w.e.slice(0, 5))})` : ""}`,
    `گیرنده: ${snap.recipient?.name ?? "-"}${snap.recipient?.phone ? ` - ${fa(snap.recipient.phone)}` : ""}`,
    ...(addr ? [`نشانی: ${addr}`] : []),
    ...(d.giftMessage ? [`متن کارت هدیه: ${d.giftMessage}`] : []),
    ...(expected !== null ? [`برآورد هزینه: ${irrFa(expected)} ریال`] : []),
    "",
    "لطفاً پس از آماده شدن، فاکتور را ارسال کنید. ممنون",
  ].join("\n");
  return { text, expected, count: items.length };
}

async function attemptsOf(db: DbExec, deliveryId: string): Promise<FulfillmentAttemptDto[]> {
  const rows = await db
    .select({ a: fulfillmentAttempts, vendorName: vendors.name })
    .from(fulfillmentAttempts)
    .innerJoin(vendors, eq(vendors.id, fulfillmentAttempts.vendorId))
    .where(eq(fulfillmentAttempts.deliveryId, deliveryId))
    .orderBy(asc(fulfillmentAttempts.attemptNo));
  return rows.map(({ a, vendorName }) => ({
    id: a.id,
    deliveryId: a.deliveryId,
    vendorId: a.vendorId,
    vendorName,
    attemptNo: a.attemptNo,
    expectedCostIrrMinor: a.expectedCostIrrMinor === null ? null : num(a.expectedCostIrrMinor),
    vendorRef: a.vendorRef,
    messageText: a.messageText,
    createdAt: a.createdAt.toISOString(),
  }));
}

function overrunBps(products: bigint, est: bigint | null): number | null {
  return est !== null && est > 0n ? Number(((products - est) * 10000n) / est) : null;
}

/** Sanity band for the IRR-per-major FX rate of a receipt, per order currency; overridable in settings (key below). */
export const FX_BANDS_KEY = "fulfillment.fx_bands";
export const DEFAULT_FX_BANDS: Record<string, { min: number; max: number }> = {
  USD: { min: 1_000, max: 100_000_000 },
  CAD: { min: 1_000, max: 100_000_000 },
  EUR: { min: 1_000, max: 100_000_000 },
  SEK: { min: 100, max: 10_000_000 },
  AED: { min: 1_000, max: 50_000_000 },
  TRY: { min: 100, max: 10_000_000 },
};
const FALLBACK_FX_BAND = { min: 100, max: 100_000_000 };
/** A receipt whose converted cost exceeds this multiple of the delivery's sale total is rejected as a typo. */
const MAX_COGS_TO_SALE = 5n;

async function fxBand(db: DbExec, currency: string): Promise<{ min: number; max: number }> {
  const [row] = await db.select().from(settings).where(eq(settings.key, FX_BANDS_KEY)).limit(1);
  const over = (row?.value ?? {}) as Record<string, { min?: number; max?: number }>;
  const base = DEFAULT_FX_BANDS[currency] ?? FALLBACK_FX_BAND;
  return { min: over[currency]?.min ?? base.min, max: over[currency]?.max ?? base.max };
}

async function receiptDto(db: DbExec, deliveryId: string): Promise<ReceiptDto | null> {
  const [r] = await db.select().from(receiptCaptures).where(eq(receiptCaptures.deliveryId, deliveryId)).limit(1);
  if (!r) return null;
  const lines = await db.select().from(receiptLines).where(eq(receiptLines.receiptId, r.id)).orderBy(asc(receiptLines.id));
  return {
    id: r.id,
    deliveryId: r.deliveryId,
    vendorId: r.vendorId,
    mediaId: r.mediaId,
    lines: lines.map((l) => ({ id: l.id, ...(l.orderItemId ? { orderItemId: l.orderItemId } : {}), description: l.description, qty: l.qty, ...(l.weightGrams !== null ? { weightGrams: l.weightGrams } : {}), costIrrMinor: num(l.costIrrMinor) })),
    productsIrrMinor: num(r.productsIrrMinor),
    vendorFeeIrrMinor: num(r.vendorFeeIrrMinor),
    estimatedIrrMinor: r.estimatedIrrMinor === null ? null : num(r.estimatedIrrMinor),
    overrunBps: overrunBps(r.productsIrrMinor, r.estimatedIrrMinor),
    fxIrrPerMajor: num(r.fxIrrPerMajor),
    currency: r.currency,
    cogsProductsMinor: num(r.cogsProductsMinor),
    cogsFeeMinor: num(r.cogsFeeMinor),
    createdAt: r.createdAt.toISOString(),
  };
}

export const vendorRouteImpls: RouteImpl[] = [
  implement(listVendorsRoute, {
    tags: ["vendors"],
    handler: async ({ db, input }) => {
      const rows = await db.select().from(vendors).orderBy(asc(vendors.countryCode), asc(vendors.name));
      return { vendors: rows.filter((v) => (!input.countryCode || v.countryCode === input.countryCode) && (!input.activeOnly || v.active)).map(vendorDto) };
    },
  }),

  implement(createVendorRoute, {
    tags: ["vendors"],
    handler: async ({ db, input }) => {
      const [v] = await db
        .insert(vendors)
        .values({
          name: input.name,
          kind: input.kind,
          countryCode: input.countryCode,
          notes: input.notes ?? null,
          active: input.active,
          contactName: input.contactName ?? null,
          contactHandle: input.contactHandle ?? null,
          channel: input.channel,
          areaSlugs: input.areaSlugs,
          deliveryFeeIrrMinor: input.deliveryFeeIrrMinor === undefined || input.deliveryFeeIrrMinor === null ? null : BigInt(input.deliveryFeeIrrMinor),
          reliabilityScore: input.reliabilityScore,
        })
        .returning();
      return vendorDto(v!);
    },
    audit: { action: "vendor.create", entityType: "vendor", entityId: (_i, o) => o.id, after: (o) => o },
  }),

  implement(updateVendorRoute, {
    tags: ["vendors"],
    handler: async ({ db, input }) => {
      const { id, ...rest } = input;
      const set: Partial<typeof vendors.$inferInsert> = { updatedAt: new Date() };
      if (rest.name !== undefined) set.name = rest.name;
      if (rest.kind !== undefined) set.kind = rest.kind;
      if (rest.countryCode !== undefined) set.countryCode = rest.countryCode;
      if (rest.notes !== undefined) set.notes = rest.notes ?? null;
      if (rest.active !== undefined) set.active = rest.active;
      if (rest.contactName !== undefined) set.contactName = rest.contactName ?? null;
      if (rest.contactHandle !== undefined) set.contactHandle = rest.contactHandle ?? null;
      if (rest.channel !== undefined) set.channel = rest.channel;
      if (rest.areaSlugs !== undefined) set.areaSlugs = rest.areaSlugs;
      if (rest.deliveryFeeIrrMinor !== undefined) set.deliveryFeeIrrMinor = rest.deliveryFeeIrrMinor === null ? null : BigInt(rest.deliveryFeeIrrMinor);
      if (rest.reliabilityScore !== undefined) set.reliabilityScore = rest.reliabilityScore;
      const [v] = await db.update(vendors).set(set).where(eq(vendors.id, id)).returning();
      if (!v) throw new ApiError(404, "not_found", "Vendor not found");
      return vendorDto(v);
    },
    audit: { action: "vendor.update", entityType: "vendor", entityId: (i) => i.id, after: (o) => o },
  }),

  implement(suggestVendorRoute, {
    tags: ["fulfillment"],
    handler: async ({ db, input }) => {
      const d = await getDelivery(db, input.id);
      const [area] = d.serviceAreaId ? await db.select({ slug: serviceAreas.slug }).from(serviceAreas).where(eq(serviceAreas.id, d.serviceAreaId)).limit(1) : [];
      const rows = await db.select().from(vendors).where(and(eq(vendors.countryCode, d.countryCode), eq(vendors.active, true)));
      const suggestions = rows
        .map((v) => {
          let score = v.reliabilityScore;
          if (v.areaSlugs.length === 0) {
            // covers the whole country
          } else if (area && v.areaSlugs.includes(area.slug)) score += 100;
          else return null;
          return { id: v.id, name: v.name, score };
        })
        .filter((s): s is NonNullable<typeof s> => s !== null)
        .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
      return { suggestions };
    },
  }),

  implement(draftVendorMessageRoute, {
    tags: ["fulfillment"],
    handler: async ({ db, input }) => {
      const m = await buildVendorMessage(db, input.id);
      return { text: m.text, language: "fa" as const, expectedCostIrrMinor: m.expected === null ? null : num(m.expected), itemCount: m.count };
    },
  }),

  implement(listFulfillmentAttemptsRoute, {
    tags: ["fulfillment"],
    handler: async ({ db, input }) => {
      await getDelivery(db, input.id);
      return { attempts: await attemptsOf(db, input.id) };
    },
  }),

  implement(placeWithVendorRoute, {
    tags: ["fulfillment"],
    handler: async ({ db, principal, input }) => {
      const d = await getDelivery(db, input.id);
      await assertClaimHolder(db, d.id, principal);
      const existing = await attemptsOf(db, d.id);
      // Replay: already placed in this fulfilment round with the same vendor; return the recorded attempt.
      if (d.state === "placed_with_vendor") {
        const last = existing[existing.length - 1];
        if (last && last.vendorId === input.vendorId) return { attempt: last, deliveryState: d.state, replayed: true };
        throw new ApiError(409, "illegal_transition", "Delivery is already placed with a vendor");
      }
      if (d.state !== "to_place") throw new ApiError(409, "illegal_transition", `Delivery is ${d.state}; only a delivery waiting to be placed can be placed`);
      const [v] = await db.select().from(vendors).where(eq(vendors.id, input.vendorId)).limit(1);
      if (!v || !v.active) throw new ApiError(404, "not_found", "Vendor not found or inactive");
      if (v.countryCode !== d.countryCode) throw new ApiError(409, "vendor_country_mismatch", "Vendor does not serve this delivery's country");
      const task = await latestTask(db, d.id);
      const msg = await buildVendorMessage(db, d.id);
      // transitionDelivery enforces the active claim, then moves the task to placed and writes the order event.
      await transitionDelivery(db as unknown as Tx, { deliveryId: d.id, to: "placed_with_vendor", actor: principal, data: { vendorId: v.id } });
      await db.update(fulfillmentTasks).set({ vendorId: v.id, updatedAt: new Date() }).where(eq(fulfillmentTasks.id, task.id));
      const [a] = await db
        .insert(fulfillmentAttempts)
        .values({ deliveryId: d.id, taskId: task.id, vendorId: v.id, attemptNo: existing.length + 1, expectedCostIrrMinor: msg.expected, vendorRef: input.vendorRef ?? null, messageText: msg.text, placedBy: principal?.type === "staff" ? principal.id : null })
        .returning({ id: fulfillmentAttempts.id });
      const attempt = (await attemptsOf(db, d.id)).find((x) => x.id === a!.id)!;
      return { attempt, deliveryState: "placed_with_vendor" as const, replayed: false };
    },
    audit: { action: "fulfillment.place_with_vendor", entityType: "delivery", entityId: (i) => i.id, after: (o) => ({ vendorId: o.attempt.vendorId, attemptNo: o.attempt.attemptNo, expectedCostIrrMinor: o.attempt.expectedCostIrrMinor }), skip: (_b, o) => o.replayed },
  }),

  implement(getReceiptRoute, {
    tags: ["fulfillment"],
    handler: async ({ db, principal, input }) => {
      // The receipt carries vendor costs: fulfillment:read alone (support) is not enough.
      if (!principal?.scopes.includes("vendors:read")) throw new ApiError(403, "forbidden", "Missing scope: vendors:read");
      await getDelivery(db, input.id);
      return { receipt: await receiptDto(db, input.id) };
    },
  }),

  implement(captureReceiptRoute, {
    tags: ["fulfillment"],
    handler: async ({ db, principal, input }) => {
      const d = await getDelivery(db, input.id);
      const replayOrConflict = async () => {
        const [row] = await db.select({ key: receiptCaptures.idempotencyKey }).from(receiptCaptures).where(eq(receiptCaptures.deliveryId, d.id)).limit(1);
        if (!row) return null;
        if (row.key !== input.idempotencyKey) throw new ApiError(409, "receipt_exists", "This delivery already has a receipt captured with a different Idempotency-Key");
        const current = await getDelivery(db, d.id);
        return { receipt: (await receiptDto(db, d.id))!, deliveryState: current.state, replayed: true };
      };
      const prior = await replayOrConflict();
      if (prior) return prior;
      await assertClaimHolder(db, d.id, principal);
      // After placement a receipt may still arrive late (out for delivery, delivered); it books COGS but only reconciles from placed_with_vendor.
      if (!["placed_with_vendor", "out_for_delivery", "delivered"].includes(d.state)) throw new ApiError(409, "illegal_transition", `Delivery is ${d.state}; a receipt is captured after the order is placed with a vendor`);
      const [m] = await db.select({ id: media.id }).from(media).where(eq(media.id, input.mediaId)).limit(1);
      if (!m) throw new ApiError(404, "not_found", "Receipt photo not found; upload it first");
      const items = await itemsOf(db, d.id);
      const itemIds = new Set(items.map((i) => i.id));
      for (const l of input.lines) if (l.orderItemId && !itemIds.has(l.orderItemId)) throw new ApiError(422, "validation_error", "A receipt line references an item from another delivery");
      const task = await latestTask(db, d.id);
      const [o] = await db.select({ currency: orders.currency }).from(orders).where(eq(orders.id, d.orderId)).limit(1);
      const currency = o!.currency;
      const products = input.lines.reduce((s, l) => s + BigInt(l.costIrrMinor), 0n);
      const fee = BigInt(input.vendorFeeIrrMinor);
      const rate = BigInt(input.fxIrrPerMajor);
      const scale = 10n ** BigInt(exponent(currency));
      const cogsProducts = divRoundHalfEven(products * scale, rate);
      const cogsFee = divRoundHalfEven(fee * scale, rate);
      const est = estimateOf(items);

      const band = await fxBand(db, currency);
      if (input.fxIrrPerMajor < band.min || input.fxIrrPerMajor > band.max) {
        throw new ApiError(422, "validation_error", `fxIrrPerMajor ${input.fxIrrPerMajor} is outside the allowed ${currency} range ${band.min}..${band.max} IRR per unit`);
      }
      const saleTotal = items.reduce((sum, i) => sum + BigInt(i.lineTotalMinor), 0n) + BigInt(d.deliveryFeeMinor ?? 0n);
      if (cogsProducts + cogsFee > saleTotal * MAX_COGS_TO_SALE) {
        throw new ApiError(422, "validation_error", "Receipt cost is more than 5x the delivery's sale total; check the amounts and the exchange rate");
      }

      const [r] = await db
        .insert(receiptCaptures)
        .values({
          deliveryId: d.id,
          taskId: task.id,
          vendorId: task.vendorId,
          mediaId: m.id,
          productsIrrMinor: products,
          vendorFeeIrrMinor: fee,
          estimatedIrrMinor: est,
          fxIrrPerMajor: rate,
          currency,
          cogsProductsMinor: cogsProducts,
          cogsFeeMinor: cogsFee,
          idempotencyKey: input.idempotencyKey,
          createdBy: principal?.type === "staff" ? principal.id : null,
        })
        .onConflictDoNothing({ target: receiptCaptures.deliveryId })
        .returning({ id: receiptCaptures.id });
      if (!r) {
        // Lost a race with a concurrent capture (unique violation): replay if it was the same key, else conflict.
        const raced = await replayOrConflict();
        if (raced) return raced;
        throw new ApiError(409, "receipt_exists", "A receipt was captured concurrently; retry");
      }
      await db.insert(receiptLines).values(
        input.lines.map((l) => ({ receiptId: r.id, orderItemId: l.orderItemId ?? null, description: l.description, qty: l.qty, weightGrams: l.weightGrams ?? null, costIrrMinor: BigInt(l.costIrrMinor) })),
      );
      await db.update(fulfillmentTasks).set({ actualCostMinor: products + fee, costCurrency: "IRR", receiptMediaId: m.id, updatedAt: new Date() }).where(eq(fulfillmentTasks.id, task.id));
      const posting = receiptCogsEntry({ receiptId: r.id, products: money(cogsProducts, currency), fee: money(cogsFee, currency) });
      if (posting) await postJournal(db, posting); // a zero-value receipt is stored and reconciled without a journal entry
      if (d.state === "placed_with_vendor") await transitionDelivery(db as unknown as Tx, { deliveryId: d.id, to: "reconciled", actor: principal, data: { receiptId: r.id } });
      const after = await getDelivery(db, d.id);
      return { receipt: (await receiptDto(db, d.id))!, deliveryState: after.state, replayed: false };
    },
    audit: {
      action: "fulfillment.capture_receipt",
      entityType: "delivery",
      entityId: (i) => i.id,
      after: (o) => ({ receiptId: o.receipt.id, productsIrrMinor: o.receipt.productsIrrMinor, vendorFeeIrrMinor: o.receipt.vendorFeeIrrMinor, cogsProductsMinor: o.receipt.cogsProductsMinor, cogsFeeMinor: o.receipt.cogsFeeMinor, overrunBps: o.receipt.overrunBps }),
      skip: (_b, o) => o.replayed,
    },
  }),
];
