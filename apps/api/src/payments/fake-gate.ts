import { eq } from "drizzle-orm";
import { users, type Db } from "@snapremote/db";
import type { Rails } from "./rails.js";
import { ApiError } from "../errors.js";

type Reader = Pick<Db, "select">;

/** Refuses a fake rail (fake card or fake chain) for an owner outside the FAKE_RAILS policy. Real rails pass untouched. */
export async function assertFakeAllowed(db: Reader, rails: Rails, rail: string, userId: string | null): Promise<void> {
  if (!rails.isFake(rail)) return;
  if (rails.fakeRailsMode() === "all") return;
  let email: string | null = null;
  if (userId && rails.fakeRailsMode() === "allowlist") {
    const [u] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
    email = u?.email ?? null;
  }
  if (!rails.fakeAllowedFor(email)) throw new ApiError(409, "rail_unavailable", `Payment method ${rail} is not available`);
}

export async function fakeAllowedForUser(db: Reader, rails: Rails, userId: string): Promise<boolean> {
  try {
    await assertFakeAllowed(db, rails, "fake", userId);
    return true;
  } catch {
    return false;
  }
}
