import { createDb } from "@snapremote/db";
import { afterAll, describe, expect, it, vi } from "vitest";

// Better Auth pins every client to 127.0.0.1 when NODE_ENV is test/development, read at import time.
// Production is what the deployed image runs, and is what makes per-IP limiting real.
vi.hoisted(() => {
  process.env.NODE_ENV = "production";
});
const { buildApp } = await import("../src/app.js");
const { PayPalRail } = await import("../src/payments/paypal.js");
const { Rails } = await import("../src/payments/rails.js");


const BASE = "http://localhost:3000";
const rails = new Rails([new PayPalRail({ clientId: "i", clientSecret: "s", webhookId: "w", env: "sandbox", fetch: (async () => new Response("{}")) as unknown as typeof fetch })], "paypal");
const dummy = createDb("postgres://u:p@127.0.0.1:1/none");
afterAll(() => dummy.close().catch(() => undefined));

// Sign-in is rejected for an unknown user before any DB write matters; the limiter runs first.
describe("rate limit per client behind a proxy", () => {
  const hit = (app: Awaited<ReturnType<typeof buildApp>>, ip: string) =>
    app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/email",
      payload: { email: "nobody@example.com", password: "wrong-password-123" },
      headers: { origin: BASE, "x-forwarded-for": ip },
    });

  it("limits distinct X-Forwarded-For clients independently when trustProxy is on", async () => {
    const app = await buildApp({
      db: dummy.db,
      logLevel: "silent",
      baseUrl: BASE,
      authSecret: "x".repeat(40),
      emailSender: { sendOtp: async () => undefined },
      rails,
      rateLimit: true,
      trustProxy: 1,
    });
    const a: number[] = [];
    for (let i = 0; i < 5; i++) a.push((await hit(app, "198.51.100.1")).statusCode);
    expect(a).toContain(429);
    expect((await hit(app, "198.51.100.2")).statusCode).not.toBe(429);
    await app.close();
  });

  it("without trustProxy all clients share the proxy address", async () => {
    const app = await buildApp({
      db: dummy.db,
      logLevel: "silent",
      baseUrl: BASE,
      authSecret: "x".repeat(40),
      emailSender: { sendOtp: async () => undefined },
      rails,
      rateLimit: true,
    });
    for (let i = 0; i < 5; i++) await hit(app, "198.51.100.1");
    expect((await hit(app, "198.51.100.2")).statusCode).toBe(429);
    await app.close();
  });
});
