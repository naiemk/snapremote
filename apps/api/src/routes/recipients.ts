import { orderableDates } from "../orders/orderable.js";
import {
  checkAddressServiceAreaRoute,
  createAddressRoute,
  createConfirmLinkRoute,
  createRecipientRoute,
  deleteAddressRoute,
  deleteRecipientRoute,
  getConfirmRoute,
  getRecipientRoute,
  listRecipientsRoute,
  normalisePhone,
  submitConfirmRoute,
  updateAddressRoute,
  updateRecipientRoute,
  validateAddress,
  ADDRESS_FORMS,
  cityCentroid,
  cityFieldFor,
  type AddressDto,
  type RecipientDto,
  type ServiceCheck,
} from "@snapremote/schemas";
import { addresses, cartDeliveries, carts, countries, recipients } from "@snapremote/db";
import { and, asc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import type { DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { pointInGeoPolygon, type GeoPolygon } from "../geo.js";
import { implement, type RouteImpl } from "../registry.js";
import { loadAreas } from "./areas.js";

type Country = RecipientDto["countryCode"];
type AddressRow = typeof addresses.$inferSelect;
export const CONFIRM_LINK_TTL_MS = 7 * 24 * 3600 * 1000;
export const hashConfirmToken = (t: string) => createHash("sha256").update(t).digest("hex");
/** Audit view of an address: the fields and the pin (never the token). */
const snapshot = (a: AddressRow) => ({ fields: a.fields, lat: a.lat, lng: a.lng, pinAccuracyM: a.pinAccuracyM, confirmedAt: a.confirmedAt });
const num = (v: string | null) => (v === null ? null : Number(v));

function userId(p: Principal | null): string {
  if (!p || p.type !== "user") throw new ApiError(403, "forbidden", "Only buyer accounts can manage recipients");
  return p.id;
}

export async function enabledCountries(db: DbExec): Promise<Set<string>> {
  return new Set((await db.select({ code: countries.code }).from(countries).where(eq(countries.enabled, true))).map((c) => c.code));
}

/** An archived recipient or address must not stay on an open-cart delivery: the quote then says delivery_incomplete, not 404. */
async function clearOpenCartTargets(db: DbExec, uid: string, match: SQL, set: { recipientId?: null; addressId?: null }): Promise<void> {
  const mine = db.select({ id: carts.id }).from(carts).where(and(eq(carts.userId, uid), eq(carts.status, "open")));
  await db.update(cartDeliveries).set(set).where(and(match, inArray(cartDeliveries.cartId, mine)));
}

export async function assertEnabled(db: DbExec, code: string): Promise<void> {
  if (!(await enabledCountries(db)).has(code)) throw new ApiError(409, "country_disabled", "Delivery to this country is not available right now");
}

function toAddress(a: AddressRow): AddressDto {
  return {
    id: a.id,
    recipientId: a.recipientId,
    countryCode: a.countryCode as Country,
    fields: a.fields as Record<string, string>,
    lat: num(a.lat),
    lng: num(a.lng),
    pinAccuracyM: a.pinAccuracyM,
    pinRequired: a.pinRequired,
    confirmedAt: a.confirmedAt ? a.confirmedAt.toISOString() : null,
    serviceAreaId: a.serviceAreaId,
    createdAt: a.createdAt.toISOString(),
  };
}

function toRecipient(r: typeof recipients.$inferSelect, addrs: AddressRow[]): RecipientDto {
  return {
    id: r.id,
    name: r.name,
    phone: r.phone,
    countryCode: r.countryCode as Country,
    addresses: addrs.filter((a) => a.recipientId === r.id).map(toAddress),
    createdAt: r.createdAt.toISOString(),
  };
}

async function ownRecipient(db: DbExec, uid: string, id: string) {
  const [r] = await db.select().from(recipients).where(and(eq(recipients.id, id), eq(recipients.userId, uid), isNull(recipients.archivedAt))).limit(1);
  if (!r) throw new ApiError(404, "not_found", "Recipient not found");
  return r;
}

async function ownAddress(db: DbExec, uid: string, id: string) {
  const [row] = await db
    .select({ a: addresses })
    .from(addresses)
    .innerJoin(recipients, eq(recipients.id, addresses.recipientId))
    .where(and(eq(addresses.id, id), eq(recipients.userId, uid), isNull(addresses.archivedAt), isNull(recipients.archivedAt)))
    .limit(1);
  if (!row) throw new ApiError(404, "not_found", "Address not found");
  return row.a;
}

async function loadRecipient(db: DbExec, r: typeof recipients.$inferSelect): Promise<RecipientDto> {
  const addrs = await db.select().from(addresses).where(and(eq(addresses.recipientId, r.id), isNull(addresses.archivedAt))).orderBy(asc(addresses.createdAt));
  return toRecipient(r, addrs);
}

/** Which active area serves a point (or the whole country), with its delivery days and windows. */
export async function serviceCheck(db: DbExec, country: string, lat: number | null, lng: number | null, fields?: Record<string, unknown> | null): Promise<ServiceCheck> {
  const areas = await loadAreas(db, { countryCode: country, activeOnly: true });
  const inside = (a: (typeof areas)[number], la: number, ln: number) => !a.polygon || pointInGeoPolygon(a.polygon as GeoPolygon, la, ln);
  let hit: (typeof areas)[number] | undefined;
  let ambiguous = false;
  if (lat !== null && lng !== null) {
    hit = areas.find((a) => a.polygon && pointInGeoPolygon(a.polygon as GeoPolygon, lat, lng)) ?? areas.find((a) => !a.polygon);
  } else if (country === "IR") {
    // No pin (optional for Iran): judge by the city centroid; an area without a polygon covers the whole country.
    const city = fields?.[cityFieldFor("IR")];
    const c = typeof city === "string" ? cityCentroid("IR", city) : null;
    // Without a known city only a country-wide (polygon-less) area can be chosen.
    const matches = c ? areas.filter((a) => inside(a, c[0], c[1])) : areas.filter((a) => !a.polygon);
    if (matches.length === 1) hit = matches[0];
    else ambiguous = matches.length > 1 || (!c && areas.length > 0);
  } else {
    hit = areas.find((a) => !a.polygon);
  }
  if (!hit) {
    return {
      served: false,
      reason: lat === null && (ambiguous || (country !== "IR" && areas.some((a) => a.polygon))) ? "no_pin" : "outside_areas",
      area: null,
      deliveryDays: [],
      deliveryWindows: [],
      orderableDates: [],
    };
  }
  return {
    served: true,
    reason: null,
    area: { id: hit.id, slug: hit.slug, name: hit.name, countryCode: hit.countryCode },
    deliveryDays: hit.deliveryDays.filter((d) => d.active),
    deliveryWindows: hit.deliveryWindows.filter((w) => w.active),
    orderableDates: orderableDates(hit.deliveryDays, hit.timezone),
  };
}

const checked = (country: Country, fields: Record<string, unknown>, pin: { lat?: number | null; lng?: number | null; pinAccuracyM?: number | null }) => {
  const r = validateAddress(country, fields, { lat: pin.lat, lng: pin.lng, accuracyM: pin.pinAccuracyM });
  if (!r.ok) throw new ApiError(400, "validation_error", r.issues.map((i) => `${i.path}: ${i.message}`).join("; "));
  return r;
};

const phoneOrThrow = (phone: string, country: Country) => {
  const e164 = normalisePhone(phone, country);
  if (!e164) throw new ApiError(400, "validation_error", "phone: Invalid phone number");
  return e164;
};

const recAudit = (action: string) => ({
  action,
  entityType: "recipient",
  entityId: (_i: unknown, o: { id: string }) => o.id,
});

export const recipientRoutes: RouteImpl[] = [
  implement(listRecipientsRoute, {
    tags: ["recipients"],
    handler: async ({ db, principal }) => {
      const uid = userId(principal);
      const rows = await db.select().from(recipients).where(and(eq(recipients.userId, uid), isNull(recipients.archivedAt))).orderBy(asc(recipients.createdAt));
      const enabled = await enabledCountries(db);
      const visible = rows.filter((r) => enabled.has(r.countryCode));
      const addrs = visible.length
        ? await db
            .select({ a: addresses })
            .from(addresses)
            .innerJoin(recipients, eq(recipients.id, addresses.recipientId))
            .where(and(eq(recipients.userId, uid), isNull(addresses.archivedAt)))
            .orderBy(asc(addresses.createdAt))
        : [];
      return {
        recipients: visible.map((r) => toRecipient(r, addrs.map((x) => x.a).filter((a) => enabled.has(a.countryCode)))),
        unavailableCount: rows.length - visible.length,
      };
    },
  }),

  implement(createRecipientRoute, {
    tags: ["recipients"],
    handler: async ({ db, input, principal }) => {
      const uid = userId(principal);
      await assertEnabled(db, input.countryCode);
      const [row] = await db
        .insert(recipients)
        .values({ userId: uid, name: input.name, countryCode: input.countryCode, phone: phoneOrThrow(input.phone, input.countryCode) })
        .returning();
      return loadRecipient(db, row!);
    },
    audit: { ...recAudit("recipient.create"), after: (o) => ({ id: o.id, countryCode: o.countryCode }) },
  }),

  implement(getRecipientRoute, {
    tags: ["recipients"],
    handler: async ({ db, input, principal }) => {
      const r = await ownRecipient(db, userId(principal), input.id);
      await assertEnabled(db, r.countryCode);
      return loadRecipient(db, r);
    },
    // Reads are not audited.
  }),

  implement(updateRecipientRoute, {
    tags: ["recipients"],
    handler: async ({ db, input, principal }) => {
      const r = await ownRecipient(db, userId(principal), input.id);
      await assertEnabled(db, r.countryCode);
      const set: Partial<typeof recipients.$inferInsert> = { updatedAt: new Date() };
      if (input.name !== undefined) set.name = input.name.trim();
      if (input.phone !== undefined) set.phone = phoneOrThrow(input.phone, r.countryCode as Country);
      const [row] = await db.update(recipients).set(set).where(eq(recipients.id, r.id)).returning();
      return loadRecipient(db, row!);
    },
    audit: { ...recAudit("recipient.update"), after: (o) => ({ id: o.id }) },
  }),

  implement(deleteRecipientRoute, {
    tags: ["recipients"],
    handler: async ({ db, input, principal }) => {
      const r = await ownRecipient(db, userId(principal), input.id);
      await assertEnabled(db, r.countryCode);
      const now = new Date();
      await db.update(addresses).set({ archivedAt: now, confirmTokenHash: null, confirmTokenExpiresAt: null }).where(and(eq(addresses.recipientId, r.id), isNull(addresses.archivedAt)));
      await db.update(recipients).set({ archivedAt: now }).where(eq(recipients.id, r.id));
      await clearOpenCartTargets(db, r.userId, eq(cartDeliveries.recipientId, r.id), { recipientId: null, addressId: null });
      return { id: r.id, archived: true as const };
    },
    audit: recAudit("recipient.archive"),
  }),

  implement(createAddressRoute, {
    tags: ["recipients"],
    handler: async ({ db, input, principal }) => {
      const r = await ownRecipient(db, userId(principal), input.id);
      await assertEnabled(db, r.countryCode);
      if (input.countryCode !== r.countryCode) throw new ApiError(400, "country_mismatch", "Address country must match the recipient's delivery country");
      const v = checked(input.countryCode, input.fields, input);
      const sc = await serviceCheck(db, r.countryCode, v.lat, v.lng, input.fields);
      const [row] = await db
        .insert(addresses)
        .values({
          recipientId: r.id,
          countryCode: r.countryCode,
          fields: v.fields,
          lat: v.lat === null ? null : String(v.lat),
          lng: v.lng === null ? null : String(v.lng),
          pinAccuracyM: v.accuracyM,
          pinRequired: v.pinRequired,
          serviceAreaId: sc.area?.id ?? null,
        })
        .returning();
      return { ...toAddress(row!), serviceCheck: sc };
    },
    audit: { action: "address.create", entityType: "address", entityId: (_i, o) => o.id, after: (o) => ({ id: o.id, recipientId: o.recipientId, countryCode: o.countryCode }) },
  }),

  implement(updateAddressRoute, {
    tags: ["recipients"],
    handler: async ({ db, input, principal }) => {
      const a = await ownAddress(db, userId(principal), input.id);
      await assertEnabled(db, a.countryCode);
      const v = checked(a.countryCode as Country, input.fields, input);
      const sc = await serviceCheck(db, a.countryCode, v.lat, v.lng, input.fields);
      const [row] = await db
        .update(addresses)
        .set({
          fields: v.fields,
          lat: v.lat === null ? null : String(v.lat),
          lng: v.lng === null ? null : String(v.lng),
          pinAccuracyM: v.accuracyM,
          serviceAreaId: sc.area?.id ?? null,
          confirmedAt: null,
          updatedAt: new Date(),
        })
        .where(eq(addresses.id, a.id))
        .returning();
      return { ...toAddress(row!), serviceCheck: sc };
    },
    audit: { action: "address.update", entityType: "address", entityId: (_i, o) => o.id, after: (o) => ({ id: o.id }) },
  }),

  implement(deleteAddressRoute, {
    tags: ["recipients"],
    handler: async ({ db, input, principal }) => {
      const a = await ownAddress(db, userId(principal), input.id);
      await assertEnabled(db, a.countryCode);
      await db.update(addresses).set({ archivedAt: new Date(), confirmTokenHash: null, confirmTokenExpiresAt: null }).where(eq(addresses.id, a.id));
      await clearOpenCartTargets(db, userId(principal), eq(cartDeliveries.addressId, a.id), { addressId: null });
      return { id: a.id, archived: true as const };
    },
    audit: { action: "address.archive", entityType: "address", entityId: (_i, o) => o.id },
  }),

  implement(checkAddressServiceAreaRoute, {
    tags: ["recipients"],
    handler: async ({ db, input, principal }) => {
      const a = await ownAddress(db, userId(principal), input.id);
      await assertEnabled(db, a.countryCode);
      return serviceCheck(db, a.countryCode, num(a.lat), num(a.lng), a.fields as Record<string, unknown>);
    },
  }),

  implement(createConfirmLinkRoute, {
    tags: ["recipients"],
    handler: async ({ db, input, principal }) => {
      const a = await ownAddress(db, userId(principal), input.id);
      await assertEnabled(db, a.countryCode);
      const token = randomBytes(32).toString("base64url");
      const expiresAt = new Date(Date.now() + CONFIRM_LINK_TTL_MS);
      // A new link replaces any earlier one.
      await db.update(addresses).set({ confirmTokenHash: hashConfirmToken(token), confirmTokenExpiresAt: expiresAt }).where(eq(addresses.id, a.id));
      return { token, path: `/confirm/${token}`, expiresAt: expiresAt.toISOString() };
    },
    audit: {
      action: "address.confirm_link_create",
      entityType: "address",
      entityId: (i) => i.id,
      after: (o) => ({ expiresAt: o.expiresAt }),
    },
  }),

  implement(getConfirmRoute, {
    tags: ["confirm"],
    mcp: false, // secret-link flow for the recipient, not an agent tool
    readOnly: true,
    handler: async ({ db, input }) => {
      const { a, r } = await byToken(db, input.token);
      return {
        recipientName: r.name.split(" ")[0] ?? r.name,
        countryCode: a.countryCode as Country,
        fields: a.fields as Record<string, string>,
        lat: num(a.lat),
        lng: num(a.lng),
        mapPin: ADDRESS_FORMS[a.countryCode as Country].pin,
        expiresAt: a.confirmTokenExpiresAt!.toISOString(),
      };
    },
  }),

  implement(submitConfirmRoute, {
    tags: ["confirm"],
    mcp: false,
    handler: async ({ db, input }) => {
      const { a } = await byToken(db, input.token);
      const country = a.countryCode as Country;
      const pinGiven = input.lat !== undefined && input.lat !== null;
      const fields = input.fields ?? (a.fields as Record<string, string>);
      const pin = pinGiven ? { lat: input.lat, lng: input.lng, pinAccuracyM: input.pinAccuracyM } : { lat: num(a.lat), lng: num(a.lng), pinAccuracyM: a.pinAccuracyM };
      const v = checked(country, fields, pin);
      const sc = await serviceCheck(db, a.countryCode, v.lat, v.lng, fields);
      // Single use: the token is consumed by the same statement that checks it.
      const [done] = await db
        .update(addresses)
        .set({
          fields: v.fields,
          lat: v.lat === null ? null : String(v.lat),
          lng: v.lng === null ? null : String(v.lng),
          pinAccuracyM: v.accuracyM,
          serviceAreaId: sc.area?.id ?? null,
          confirmedAt: new Date(),
          confirmTokenHash: null,
          confirmTokenExpiresAt: null,
          updatedAt: new Date(),
        })
        .where(and(eq(addresses.id, a.id), eq(addresses.confirmTokenHash, hashConfirmToken(input.token)), sql`${addresses.confirmTokenExpiresAt} > now()`))
        .returning({ id: addresses.id });
      if (!done) throw new ApiError(404, "link_invalid", "This link is invalid or was already used");
      return { confirmed: true as const, addressId: a.id, corrected: Boolean(input.fields) || pinGiven };
    },
    audit: {
      action: "address.confirm_by_link",
      entityType: "address",
      entityId: (_i, o) => o.addressId,
      before: async ({ db, input }) => {
        const [a] = await db.select().from(addresses).where(eq(addresses.confirmTokenHash, hashConfirmToken(input.token))).limit(1);
        return a ? snapshot(a) : null;
      },
      after: async (o, _i, { db }) => {
        const [a] = await db.select().from(addresses).where(eq(addresses.id, o.addressId)).limit(1);
        return a ? snapshot(a) : null;
      },
    },
  }),
];

async function byToken(db: DbExec, token: string) {
  const [row] = await db
    .select({ a: addresses, r: recipients })
    .from(addresses)
    .innerJoin(recipients, eq(recipients.id, addresses.recipientId))
    .where(and(eq(addresses.confirmTokenHash, hashConfirmToken(token)), isNull(addresses.archivedAt), isNull(recipients.archivedAt)))
    .limit(1);
  if (!row) throw new ApiError(404, "link_invalid", "This link is invalid or was already used");
  if (row.a.confirmTokenExpiresAt && row.a.confirmTokenExpiresAt <= new Date()) throw new ApiError(410, "link_expired", "This link has expired");
  await assertEnabled(db, row.a.countryCode);
  return row;
}
