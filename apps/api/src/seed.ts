import { accounts, staffRoles, users, type Db } from "@snapremote/db";
import { hashPassword } from "better-auth/crypto";
import { count, eq } from "drizzle-orm";

/**
 * Creates the bootstrap admin when no staff user exists. The account has no TOTP yet:
 * it can sign in with the password but every scoped call is refused (two_factor_required)
 * until it enrols via /v1/auth/two-factor/enable.
 */
export async function seedBootstrapAdmin(
  db: Db,
  email: string,
  password: string,
  log: { warn: (o: object, m: string) => void } = { warn: (o, m) => console.warn(m, o) },
): Promise<"created" | "skipped" | "email_taken"> {
  const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(users).where(eq(users.kind, "staff"));
  if (n > 0) return "skipped";
  const passwordHash = await hashPassword(password);
  const outcome = await db.transaction(async (tx) => {
    const [u] = await tx
      .insert(users)
      .values({ email: email.toLowerCase(), name: "Bootstrap admin", kind: "staff", emailVerified: true })
      .onConflictDoNothing()
      .returning({ id: users.id });
    if (!u) return "email_taken" as const;
    await tx.insert(accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: passwordHash });
    await tx.insert(staffRoles).values({ userId: u!.id, role: "admin" });
    return "created" as const;
  });
  if (outcome === "email_taken") log.warn({ email }, "bootstrap admin not created: the email already belongs to a non-staff user");
  return outcome;
}
