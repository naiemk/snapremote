import { archiveStaffRoute, createStaffRoute, listStaffRoute, type StaffDto, type StaffRoleName } from "@snapremote/schemas";
import { accounts, sessions, staffRoles, users } from "@snapremote/db";
import { hashPassword } from "better-auth/crypto";
import { and, eq, sql } from "drizzle-orm";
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
  implement(listStaffRoute, { tags: ["staff"], handler: async ({ db }) => ({ staff: await loadStaff(db) }) }),

  implement(createStaffRoute, {
    tags: ["staff"],
    mcp: false, // carries a password
    prepare: async (input) => hashPassword(input.password),
    handler: async ({ db, input, prepared }) => {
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
    handler: async ({ db, input, principal }) => {
      const [existing] = (await loadStaff(db, input.id)).filter((s) => s.id === input.id);
      if (!existing) throw new ApiError(404, "not_found", "Staff member not found");
      if (input.id === principal?.id) throw new ApiError(400, "cannot_archive_self", "You cannot disable your own account");
      await db.update(users).set({ archivedAt: sql`coalesce(${users.archivedAt}, now())` }).where(eq(users.id, input.id));
      await db.delete(sessions).where(eq(sessions.userId, input.id));
      return (await loadStaff(db, input.id))[0]!;
    },
    audit: { action: "staff.archive", entityType: "user", entityId: (i) => i.id },
  }),
];
