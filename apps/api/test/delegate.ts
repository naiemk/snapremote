import { staffRoles, users, type Db } from "@snapremote/db";
import { and, eq } from "drizzle-orm";

const cache = new WeakMap<object, Promise<string>>();
/** A 2FA-enabled admin staff user that test keys are "created by", so human-only scopes stay effective (delegated keys). */
export function delegateCreator(db: Db): Promise<string> {
  let p = cache.get(db);
  if (!p) {
    p = (async () => {
      // Reuse a staff admin a test already seeded (the bootstrap seed refuses to run once any staff user exists).
      const [existing] = await db.select({ id: users.id }).from(users).innerJoin(staffRoles, eq(staffRoles.userId, users.id)).where(and(eq(users.kind, "staff"), eq(staffRoles.role, "admin"))).limit(1);
      if (existing) return existing.id;
      const [u] = await db
        .insert(users)
        .values({ email: `delegate-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`, kind: "staff", emailVerified: true, twoFactorEnabled: true })
        .returning({ id: users.id });
      await db.insert(staffRoles).values({ userId: u!.id, role: "admin" });
      return u!.id;
    })();
    cache.set(db, p);
  }
  return p;
}
