import { HUMAN_ONLY_SCOPES, scopesForRoles } from "@snapremote/schemas";
import { apiTokens, staffRoles, users, type Db } from "@snapremote/db";
import { and, eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { ApiError } from "../errors.js";
import type { Auth } from "./auth.js";
import { hashToken, TOKEN_PREFIX } from "./tokens.js";

export type PrincipalType = "user" | "staff" | "token";

export interface Principal {
  type: PrincipalType;
  id: string;
  email: string | null;
  roles: string[];
  scopes: string[];
  /** A guest-checkout session (Better Auth anonymous user): may use only the routes in GUEST_ROUTES. */
  anonymous?: boolean;
  /** A token holding delegated human-only scopes: the staff user it acts for (audited). */
  onBehalfOf?: string;
}

const LAST_USED_THROTTLE_MS = 60_000;
const MAX_TOKEN_DEPTH = 32;

type TokenRow = typeof apiTokens.$inferSelect;

/** True when any ancestor in the parent chain is revoked (or the chain is broken/too deep). */
async function ancestorRevoked(db: Db, row: TokenRow): Promise<boolean> {
  let parentId = row.parentTokenId;
  for (let depth = 0; parentId; depth++) {
    if (depth >= MAX_TOKEN_DEPTH) return true;
    const [parent] = await db.select().from(apiTokens).where(eq(apiTokens.id, parentId)).limit(1);
    if (!parent || parent.revokedAt) return true;
    parentId = parent.parentTokenId;
  }
  return false;
}

/** Bearer sr_ token first, then a Better Auth session cookie. Returns null when anonymous. */
export async function resolvePrincipal(req: FastifyRequest, deps: { db: Db; auth: Auth }): Promise<Principal | null> {
  const header = req.headers.authorization;
  if (header) {
    const m = /^Bearer\s+(\S+)$/i.exec(header);
    if (!m || !m[1]!.startsWith(TOKEN_PREFIX)) throw new ApiError(401, "unauthorized", "Invalid Authorization header");
    const [row] = await deps.db.select().from(apiTokens).where(eq(apiTokens.tokenHash, hashToken(m[1]!))).limit(1);
    if (!row || row.revokedAt || (row.expiresAt && row.expiresAt <= new Date()) || (await ancestorRevoked(deps.db, row))) {
      throw new ApiError(401, "unauthorized", "Token is invalid, expired or revoked");
    }
    const now = Date.now();
    if (!row.lastUsedAt || now - row.lastUsedAt.getTime() >= LAST_USED_THROTTLE_MS) {
      await deps.db.update(apiTokens).set({ lastUsedAt: new Date(now) }).where(eq(apiTokens.id, row.id));
    }
    const humanOnly = row.scopes.filter((sc) => (HUMAN_ONLY_SCOPES as readonly string[]).includes(sc));
    if (!humanOnly.length) return { type: "token", id: row.id, email: null, roles: [], scopes: row.scopes };
    // Delegated scopes live only as long as the creating staff user is active and still holds them.
    let current: string[] = [];
    if (row.createdBy) {
      const [creator] = await deps.db.select({ archivedAt: users.archivedAt, kind: users.kind, twoFactor: users.twoFactorEnabled }).from(users).where(eq(users.id, row.createdBy)).limit(1);
      if (creator && !creator.archivedAt && creator.kind === "staff" && creator.twoFactor) {
        const roleRows = await deps.db.select({ role: staffRoles.role }).from(staffRoles).where(eq(staffRoles.userId, row.createdBy));
        current = scopesForRoles(roleRows.map((r) => r.role));
      }
    }
    const scopes = row.scopes.filter((sc) => !humanOnly.includes(sc) || current.includes(sc));
    const delegated = scopes.some((sc) => humanOnly.includes(sc));
    return { type: "token", id: row.id, email: null, roles: [], scopes, ...(delegated && row.createdBy ? { onBehalfOf: row.createdBy } : {}) };
  }

  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  if (!headers.has("cookie")) return null;
  const session = await deps.auth.api.getSession({ headers });
  if (!session) return null;
  const user = session.user as { id: string; email: string; kind?: string; twoFactorEnabled?: boolean | null; isAnonymous?: boolean | null };
  const [live] = await deps.db.select({ archivedAt: users.archivedAt }).from(users).where(eq(users.id, user.id)).limit(1);
  if (!live || live.archivedAt) return null;
  if (user.kind !== "staff") return { type: "user", id: user.id, email: user.email, roles: [], scopes: [], ...(user.isAnonymous ? { anonymous: true } : {}) };
  if (!user.twoFactorEnabled) {
    throw new ApiError(403, "two_factor_required", "Staff accounts must enrol two-factor authentication");
  }
  const rows = await deps.db.select({ role: staffRoles.role }).from(staffRoles).where(and(eq(staffRoles.userId, user.id)));
  const roles = rows.map((r) => r.role);
  return { type: "staff", id: user.id, email: user.email, roles, scopes: scopesForRoles(roles) };
}
