import {
  createApiTokenRoute,
  listApiTokensRoute,
  listCountriesRoute,
  revokeApiTokenRoute,
  whoamiRoute,
  HUMAN_ONLY_SCOPES,
  hasScope,
  type ApiToken,
} from "@snapremote/schemas";
import { apiTokens, countries } from "@snapremote/db";
import { desc, eq } from "drizzle-orm";
import type { z } from "zod";
import { generateToken } from "../auth/tokens.js";
import { ApiError } from "../errors.js";
import { implement, type RouteImpl } from "../registry.js";
import { notificationRoutes } from "./notifications.js";
import { ledgerRouteImpls } from "./ledger.js";
import { cfoRouteImpls } from "./cfo.js";
import { paymentRouteImpls } from "./payments.js";
import { catalogRouteImpls } from "./catalog.js";
import { areaRoutes, cityRoutes } from "./areas.js";
import { recipientRoutes } from "./recipients.js";
import { cartRoutes } from "./cart.js";
import { packageRoutes } from "./packages.js";
import { orderRoutes } from "./orders.js";
import { fulfillmentRoutes } from "./fulfillment.js";
import { staffRoutes } from "./staff.js";
import { careRoutes } from "./care.js";
import { alertRoutes } from "./alerts.js";
import { contentRoutes } from "./content.js";
import { proposalRoutes } from "./proposals.js";
import { reportRoutes } from "./reports.js";
import { subscriptionRoutes } from "./subscriptions.js";
import { walletRouteImpls } from "./wallet.js";
import { reviewRouteImpls } from "./reviews.js";
import { referralRouteImpls } from "./referrals.js";
import { cryptoRouteImpls } from "./crypto.js";
import { finControlRouteImpls } from "./fincontrols.js";
import { disputeRouteImpls } from "./disputes.js";
import { complianceRouteImpls } from "./compliance.js";
import { searchRoutes } from "./search.js";
import { requestRouteImpls } from "./requests.js";
import { vendorRouteImpls } from "./vendors.js";
import { accountRoutes } from "./account.js";
import { auditRoutes } from "./audit.js";
import { analyticsRouteImpls } from "./analytics.js";
import { regionRoutes } from "./regions.js";

type TokenRow = typeof apiTokens.$inferSelect;
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const toApiToken = (r: TokenRow): ApiToken => ({
  id: r.id,
  name: r.name,
  prefix: r.prefix,
  scopes: r.scopes,
  expiresAt: iso(r.expiresAt),
  revokedAt: iso(r.revokedAt),
  lastUsedAt: iso(r.lastUsedAt),
  createdAt: r.createdAt.toISOString(),
});

export const routeImpls: RouteImpl[] = [
  ...catalogRouteImpls,
  ...regionRoutes,
  ...searchRoutes,
  ...requestRouteImpls,
  ...vendorRouteImpls,
  implement(listCountriesRoute, {
    tags: ["countries"],
    handler: async ({ db }) => {
      const rows = await db.select().from(countries).orderBy(countries.code);
      return {
        countries: rows.map((c) => ({
          code: c.code,
          enabled: c.enabled,
          addressSchema: c.addressSchema as z.infer<typeof listCountriesRoute.output>["countries"][number]["addressSchema"],
        })),
      };
    },
  }),

  implement(whoamiRoute, {
    tags: ["auth"],
    handler: async ({ principal }) => {
      const p = principal!;
      return { type: p.type, id: p.id, email: p.anonymous ? null : p.email, roles: p.roles, scopes: p.scopes, ...(p.anonymous ? { anonymous: true } : {}) };
    },
  }),

  implement(createApiTokenRoute, {
    tags: ["tokens"],
    handler: async ({ db, input, principal }) => {
      // Human-only scopes are delegated, never minted by a token: only a signed-in staff user may grant them
      // (and the escalation check below requires them to hold each one).
      const forbidden = principal?.type === "staff" ? [] : input.scopes.filter((s) => HUMAN_ONLY_SCOPES.includes(s));
      if (forbidden.length) throw new ApiError(400, "invalid_scope", `Scopes not grantable to tokens: ${forbidden.join(", ")}`);
      const scopes = [...new Set(input.scopes)];
      const held = principal?.scopes ?? [];
      const escalated = scopes.filter((s) => !hasScope(held, s));
      if (escalated.length) throw new ApiError(403, "scope_escalation", `Cannot grant scopes you do not hold: ${escalated.join(", ")}`);
      const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
      if (expiresAt && expiresAt <= new Date()) throw new ApiError(400, "invalid_expiry", "expiresAt must be in the future");
      if (scopes.some((s) => HUMAN_ONLY_SCOPES.includes(s))) {
        if (!expiresAt || expiresAt.getTime() > Date.now() + 90 * 86_400_000) {
          throw new ApiError(400, "invalid_expiry", "Keys with human-only scopes must set expiresAt no more than 90 days ahead");
        }
      }
      let parentTokenId: string | null = null;
      if (principal?.type === "token") {
        const [parent] = await db.select().from(apiTokens).where(eq(apiTokens.id, principal.id)).limit(1);
        if (!parent) throw new ApiError(401, "unauthorized", "Token not found");
        if (!expiresAt) throw new ApiError(400, "invalid_expiry", "Tokens created by a token must set expiresAt");
        if (parent.expiresAt && expiresAt > parent.expiresAt) {
          throw new ApiError(400, "invalid_expiry", "expiresAt cannot be later than the creating token's expiry");
        }
        parentTokenId = parent.id;
      }
      const { token, prefix, hash } = generateToken();
      const [row] = await db
        .insert(apiTokens)
        .values({
          name: input.name,
          prefix,
          tokenHash: hash,
          scopes,
          parentTokenId,
          createdBy: principal?.type === "staff" ? principal.id : null,
          expiresAt,
        })
        .returning();
      return { ...toApiToken(row!), token };
    },
    audit: {
      action: "api_token.create",
      entityType: "api_token",
      entityId: (_i, o) => o.id,
      after: ({ token: _secret, ...rest }) => rest,
    },
  }),

  implement(listApiTokensRoute, {
    tags: ["tokens"],
    handler: async ({ db }) => ({ tokens: (await db.select().from(apiTokens).orderBy(desc(apiTokens.createdAt))).map(toApiToken) }),
  }),

  implement(revokeApiTokenRoute, {
    tags: ["tokens"],
    handler: async ({ db, input }) => {
      const [existing] = await db.select().from(apiTokens).where(eq(apiTokens.id, input.id)).limit(1);
      if (!existing) throw new ApiError(404, "not_found", "Token not found");
      if (existing.revokedAt) return toApiToken(existing);
      const [row] = await db.update(apiTokens).set({ revokedAt: new Date() }).where(eq(apiTokens.id, input.id)).returning();
      return toApiToken(row!);
    },
    audit: {
      action: "api_token.revoke",
      entityType: "api_token",
      entityId: (i) => i.id,
      skip: (before) => Boolean((before as { revokedAt?: string | null } | null)?.revokedAt),
      before: async ({ db, input }) => {
        const [r] = await db.select().from(apiTokens).where(eq(apiTokens.id, input.id)).limit(1);
        return r ? toApiToken(r) : null;
      },
    },
  }),

  ...notificationRoutes,
  ...paymentRouteImpls,
  ...ledgerRouteImpls,
  ...cfoRouteImpls,
  ...recipientRoutes, ...cartRoutes, ...orderRoutes, ...fulfillmentRoutes,
  ...areaRoutes,
  ...cityRoutes,
  ...staffRoutes,
  ...careRoutes,
  ...walletRouteImpls,
  ...reviewRouteImpls,
  ...referralRouteImpls,
  ...cryptoRouteImpls,
  ...finControlRouteImpls,
  ...disputeRouteImpls,
  ...complianceRouteImpls,
  ...subscriptionRoutes,
  ...packageRoutes,
  ...alertRoutes,
  ...contentRoutes,
  ...proposalRoutes,
  ...reportRoutes,
  ...accountRoutes,
  ...auditRoutes,
  ...analyticsRouteImpls,
];
