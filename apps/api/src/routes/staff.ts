import { archiveStaffRoute, createStaffRoute, listStaffRoute, type StaffDto, type StaffRoleName } from "@snapremote/schemas";
import { accounts, apiTokens, sessions, staffRoles, users } from "@snapremote/db";
import { hashPassword } from "better-auth/crypto";
import { and, count, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { DbExec } from "../audit.js";
import { ApiError } from "../errors.js";
import { implement, type RouteImpl } from "../registry.js";

async function loadStaff(db: DbExec, id?: string): Promise<StaffDto[]> {
  const rows = await db
    .select({ id: users.id, email: users.email, name: users.name, twoFactorEnabled: users.twoFactorEnabled, archivedAt: users.archivedAt, createdAt: users.createdAt })
    .from(users)
    .where(id ? and(eq(users.id, id), eq(users.kind, "staff")) : eq(users.kind, "staff"))
    .orderBy(users.createdAt);
  const roles = await db.select({ userId: staffRoles.userId, role: staffRoles.role }).from(staffRoles);
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    name: r.name,
    roles: roles.filter((x) => x.userId === r.id).map((x) => x.role as StaffRoleName),
    twoFactorEnabled: r.twoFactorEnabled,
    archivedAt: r.archivedAt ? r.archivedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  }));
}

export const staffRoutes: RouteImpl[] = [
  implement(listStaffRoute, { tags: ["staff"], mcp: false, handler: async ({ db }) => ({ staff: await loadStaff(db) }) }),

  implement(createStaffRoute, {
    tags: ["staff"],
    mcp: false, // carries a password; staff admin is human-only
    prepare: async (input) => hashPassword(input.password),
    handler: async ({ db, input, prepared, principal }) => {
      if (principal?.type === "token") throw new ApiError(403, "human_required", "Creating staff needs a signed-in human, not an API key");
      const [u] = await db
        .insert(users)
        .values({ email: input.email.toLowerCase(), name: input.name ?? null, kind: "staff", emailVerified: true })
        .onConflictDoNothing()
        .returning({ id: users.id });
      if (!u) throw new ApiError(409, "email_taken", "That email is already registered");
      await db.insert(accounts).values({ userId: u.id, accountId: u.id, providerId: "credential", password: prepared as string });
      await db.insert(staffRoles).values([...new Set(input.roles)].map((role) => ({ userId: u.id, role })));
      return (await loadStaff(db, u.id))[0]!;
    },
    audit: { action: "staff.create", entityType: "user", entityId: (_i, o) => o.id, after: (o) => ({ email: o.email, roles: o.roles }) },
  }),

  implement(archiveStaffRoute, {
    tags: ["staff"],
    mcp: false, // staff administration is human-only
    handler: async ({ db, input, principal }) => {
      if (principal?.type === "token") throw new ApiError(403, "human_required", "Disabling staff needs a signed-in human, not an API key");
      const [existing] = (await loadStaff(db, input.id)).filter((s) => s.id === input.id);
      if (!existing) throw new ApiError(404, "not_found", "Staff member not found");
      if (input.id === principal?.id) throw new ApiError(400, "cannot_archive_self", "You cannot disable your own account");
      if (existing.roles.includes("admin") && !existing.archivedAt) {
        // lock the active admins so two concurrent archives cannot remove the last one
        const admins = await db.execute(sql`select u.id from ${users} u join ${staffRoles} r on r.user_id = u.id
          where u.kind = 'staff' and u.archived_at is null and r.role = 'admin' for update of u`);
        if (admins.rows.length <= 1) throw new ApiError(409, "last_admin", "At least one active admin is required");
      }
      await db.update(users).set({ archivedAt: sql`coalesce(${users.archivedAt}, now())` }).where(eq(users.id, input.id));
      await db.delete(sessions).where(eq(sessions.userId, input.id));
      await db.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.createdBy, input.id), isNull(apiTokens.revokedAt)));
      return (await loadStaff(db, input.id))[0]!;
    },
    audit: { action: "staff.archive", entityType: "user", entityId: (i) => i.id,
      after: async (_o, i, ctx) => {
        const [r] = await ctx.db.select({ n: count() }).from(apiTokens).where(and(eq(apiTokens.createdBy, i.id), isNotNull(apiTokens.revokedAt)));
        return { archived: true, revokedTokens: r?.n ?? 0 };
      },
    },
  }),
];
