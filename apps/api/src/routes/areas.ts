import {
  citiesFor,
  geoSearchRoute,
  createServiceAreaRoute,
  listCitiesRoute,
  listServiceAreasRoute,
  disableCountryRoute,
  setCountryEnabledRoute,
  setDeliveryDaysRoute,
  setDeliveryWindowsRoute,
  updateServiceAreaRoute,
  type ServiceAreaDto,
} from "@snapremote/schemas";
import { addresses, alerts, countries, deliveryDays, deliveryWindows, serviceAreas } from "@snapremote/db";
import { asc, eq } from "drizzle-orm";
import { geoSearcher } from "../geo-search.js";
import { ApiError } from "../errors.js";
import { implement, type RouteImpl } from "../registry.js";
import type { DbExec } from "../audit.js";

const hhmm = (t: string) => t.slice(0, 5);

export async function loadAreas(db: DbExec, filter: { id?: string; countryCode?: string; activeOnly?: boolean } = {}): Promise<ServiceAreaDto[]> {
  const rows = await db.select().from(serviceAreas).orderBy(asc(serviceAreas.countryCode), asc(serviceAreas.slug));
  const days = await db.select().from(deliveryDays).orderBy(asc(deliveryDays.weekday));
  const wins = await db.select().from(deliveryWindows).orderBy(asc(deliveryWindows.startsAt));
  return rows
    .filter((a) => (!filter.id || a.id === filter.id) && (!filter.countryCode || a.countryCode === filter.countryCode) && (!filter.activeOnly || a.active))
    .map((a) => ({
      id: a.id,
      countryCode: a.countryCode as ServiceAreaDto["countryCode"],
      slug: a.slug,
      name: a.name as Record<string, string>,
      polygon: (a.polygon ?? null) as ServiceAreaDto["polygon"],
      timezone: a.timezone,
      active: a.active,
      deliveryDays: days
        .filter((d) => d.serviceAreaId === a.id)
        .map((d) => ({ weekday: d.weekday, cutoffTime: hhmm(d.cutoffTime), leadDays: d.leadDays, active: d.active })),
      deliveryWindows: wins
        .filter((w) => w.serviceAreaId === a.id)
        .map((w) => ({ id: w.id, label: w.label, startsAt: hhmm(w.startsAt), endsAt: hhmm(w.endsAt), active: w.active })),
    }));
}

async function one(db: DbExec, id: string): Promise<ServiceAreaDto> {
  const [a] = await loadAreas(db, { id });
  if (!a) throw new ApiError(404, "not_found", "Service area not found");
  return a;
}

const auditArea = (action: string) => ({
  action,
  entityType: "service_area",
  entityId: (_i: unknown, o: ServiceAreaDto) => o.id,
  before: async ({ db, input }: { db: DbExec; input: { id: string } }) => (await loadAreas(db, { id: input.id }))[0] ?? null,
});

export const areaRoutes: RouteImpl[] = [
  implement(listServiceAreasRoute, {
    tags: ["service-areas"],
    handler: async ({ db, input }) => ({ areas: await loadAreas(db, { countryCode: input.countryCode }) }),
  }),

  implement(createServiceAreaRoute, {
    tags: ["service-areas"],
    handler: async ({ db, input }) => {
      const [country] = await db.select().from(countries).where(eq(countries.code, input.countryCode)).limit(1);
      if (!country) throw new ApiError(404, "not_found", "Country not found");
      try {
        const [row] = await db
          .insert(serviceAreas)
          .values({
            countryCode: input.countryCode,
            slug: input.slug,
            name: input.name,
            polygon: input.polygon ?? null,
            timezone: input.timezone,
            active: input.active,
          })
          .returning();
        return await one(db, row!.id);
      } catch (e) {
        if ((e as { code?: string; cause?: { code?: string } }).cause?.code === "23505") throw new ApiError(409, "slug_taken", "Slug already used in this country");
        throw e;
      }
    },
    audit: { action: "service_area.create", entityType: "service_area", entityId: (_i, o) => o.id },
  }),

  implement(updateServiceAreaRoute, {
    tags: ["service-areas"],
    handler: async ({ db, input }) => {
      await one(db, input.id);
      if (input.polygon === null && input.wholeCountry !== true) {
        throw new ApiError(400, "whole_country_required", "polygon: null makes the area cover the whole country; pass wholeCountry: true to confirm");
      }
      const set: Partial<typeof serviceAreas.$inferInsert> = {};
      if (input.name !== undefined) set.name = input.name;
      if (input.polygon !== undefined) set.polygon = input.polygon;
      if (input.timezone !== undefined) set.timezone = input.timezone;
      if (input.active !== undefined) set.active = input.active;
      if (Object.keys(set).length) await db.update(serviceAreas).set(set).where(eq(serviceAreas.id, input.id));
      return one(db, input.id);
    },
    audit: auditArea("service_area.update"),
  }),

  implement(setDeliveryDaysRoute, {
    tags: ["service-areas"],
    handler: async ({ db, input }) => {
      await one(db, input.id);
      if (new Set(input.days.map((d) => d.weekday)).size !== input.days.length) throw new ApiError(400, "duplicate_weekday", "One entry per weekday");
      await db.delete(deliveryDays).where(eq(deliveryDays.serviceAreaId, input.id));
      if (input.days.length) await db.insert(deliveryDays).values(input.days.map((d) => ({ ...d, serviceAreaId: input.id })));
      return one(db, input.id);
    },
    audit: auditArea("service_area.set_delivery_days"),
  }),

  implement(setDeliveryWindowsRoute, {
    tags: ["service-areas"],
    handler: async ({ db, input }) => {
      await one(db, input.id);
      for (const w of input.windows) if (w.startsAt >= w.endsAt) throw new ApiError(400, "invalid_window", `Window "${w.label}" must start before it ends`);
      await db.delete(deliveryWindows).where(eq(deliveryWindows.serviceAreaId, input.id));
      if (input.windows.length) await db.insert(deliveryWindows).values(input.windows.map((w) => ({ ...w, serviceAreaId: input.id })));
      return one(db, input.id);
    },
    audit: auditArea("service_area.set_delivery_windows"),
  }),

  implement(disableCountryRoute, {
    tags: ["countries"],
    handler: async ({ db, input, principal }) => {
      const [cur] = await db.select({ enabled: countries.enabled }).from(countries).where(eq(countries.code, input.code)).for("update").limit(1);
      if (!cur) throw new ApiError(404, "not_found", "Country not found");
      const [row] = await db.update(countries).set({ enabled: false }).where(eq(countries.code, input.code)).returning();
      await db.update(addresses).set({ confirmTokenHash: null, confirmTokenExpiresAt: null }).where(eq(addresses.countryCode, input.code));
      if (cur.enabled) {
        // Tell the admins: an agent stopped a country.
        await db.insert(alerts).values({
          rule: "country_disabled",
          severity: "critical",
          dedupKey: `country_disabled:${input.code}`,
          entityType: "country",
          entityId: input.code,
          title: `Country ${input.code} was disabled by an agent key`,
          detail: { reason: input.reason, by: principal?.id ?? null },
        }).onConflictDoNothing();
      }
      return { code: row!.code, enabled: row!.enabled };
    },
    audit: {
      action: "country.disable",
      entityType: "country",
      entityId: (i) => i.code,
      before: async ({ db, input }) => {
        const [c] = await db.select({ enabled: countries.enabled }).from(countries).where(eq(countries.code, input.code)).limit(1);
        return c ?? null;
      },
      skip: (before) => (before as { enabled?: boolean } | null)?.enabled === false,
      after: (o, i) => ({ enabled: o.enabled, reason: i.reason }),
    },
  }),

  implement(setCountryEnabledRoute, {
    tags: ["countries"],
    // Kill switch: human admins only, never an agent tool.
    mcp: false,
    handler: async ({ db, input }) => {
      const [row] = await db.update(countries).set({ enabled: input.enabled }).where(eq(countries.code, input.code)).returning();
      if (!row) throw new ApiError(404, "not_found", "Country not found");
      // Pending confirm links must not outlive the switch.
      if (!input.enabled) {
        await db.update(addresses).set({ confirmTokenHash: null, confirmTokenExpiresAt: null }).where(eq(addresses.countryCode, input.code));
      }
      return { code: row.code, enabled: row.enabled };
    },
    audit: {
      action: "country.set_enabled",
      entityType: "country",
      entityId: (i) => i.code,
      before: async ({ db, input }) => {
        const [c] = await db.select({ enabled: countries.enabled }).from(countries).where(eq(countries.code, input.code)).limit(1);
        return c ?? null;
      },
      after: (o, i) => ({ enabled: o.enabled, reason: i.reason }),
    },
  }),
];

export const cityRoutes: RouteImpl[] = [
  implement(listCitiesRoute, { tags: ["areas"], handler: async ({ input }) => ({ cities: citiesFor(input.countryCode) }) }),
  implement(geoSearchRoute, { tags: ["areas"], handler: async ({ input }) => ({ point: await geoSearcher.search(input.country, input.city, input.q) }) }),
];
