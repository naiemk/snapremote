import { isAllowedPushEndpoint, defineRoute } from "@snapremote/schemas";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { safeRequestId } from "../src/app.js";
import { toolList, toolVisible } from "../src/mcp.js";
import { sendPushToUser } from "../src/notifications/push.js";
import type { RouteImpl } from "../src/registry.js";

describe("push endpoint allowlist", () => {
  it("accepts the known push services over https", () => {
    for (const u of ["https://fcm.googleapis.com/fcm/send/abc", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=x", "https://web.push.apple.com/Q1"]) {
      expect(isAllowedPushEndpoint(u), u).toBe(true);
    }
  });
  it("rejects http, internal hosts, lookalikes and credentials", () => {
    for (const u of ["http://fcm.googleapis.com/x", "https://127.0.0.1/x", "https://169.254.169.254/", "https://fcm.googleapis.com.evil.com/x", "https://evilpush.services.mozilla.com/x", "https://push.services.mozilla.com/x", "https://u:p@fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "not a url"]) {
      expect(isAllowedPushEndpoint(u), u).toBe(false);
    }
  });
  it("sendPushToUser skips and deletes a stored endpoint outside the allowlist", async () => {
    const rows = [{ id: "1", endpoint: "https://internal.example/x", p256dh: "a", auth: "b" }];
    let deleted = 0;
    const db = {
      select: () => ({ from: () => ({ where: () => Object.assign(Promise.resolve(rows), { limit: async () => [] }) }) }),
      delete: () => ({ where: async () => void deleted++ }),
    };
    const sent: string[] = [];
    const n = await sendPushToUser(db as never, { publicKey: "k", send: async (t) => void sent.push(t.endpoint) }, "u", "order_confirmed", { title: "t", body: "b", url: "/" });
    expect(n).toBe(0);
    expect(sent).toEqual([]);
    expect(deleted).toBe(1);
  });
});

describe("request id", () => {
  it("keeps a UUID and replaces anything else", () => {
    const id = "123e4567-e89b-42d3-a456-426614174000";
    expect(safeRequestId(id)).toBe(id);
    for (const bad of ["abc", "x\nINJECT", "a".repeat(5000), undefined, ["123e4567-e89b-42d3-a456-426614174000"]]) {
      const out = safeRequestId(bad as never);
      expect(out).not.toBe(bad);
      expect(out).toMatch(/^[0-9a-f-]{36}$/);
    }
  });
});

describe("MCP tool visibility", () => {
  const impl = (name: string, scope: string): RouteImpl =>
    ({ name, mcp: true, def: defineRoute({ name, method: "GET", path: `/v1/${name}`, input: z.object({}), output: z.object({}), scope: scope as never }) }) as unknown as RouteImpl;
  const impls = [impl("pub", "public"), impl("mine", "self"), impl("whoami", "self")];
  const token = { type: "token", scopes: ["public"] } as never;
  it("CallTool and ListTools share one predicate", () => {
    for (const p of [null, token]) {
      const listed = toolList(impls, p).map((t) => t.name);
      expect(impls.filter((i) => toolVisible(i, p)).map((i) => i.name)).toEqual(listed);
    }
    expect(toolVisible(impls[1]!, token)).toBe(false);
    expect(toolVisible(impls[0]!, null)).toBe(true);
  });
});

describe("CSRF origin hook", () => {
  it("blocks Origin: null on a cookie-authenticated mutation", async () => {
    const { buildApp } = await import("../src/app.js");
    const app = await buildApp({ db: {} as never, logLevel: "silent", baseUrl: "http://localhost:3000", authSecret: "x".repeat(40), devMode: true });
    const res = await app.inject({ method: "POST", url: "/v1/cart/deliveries", headers: { origin: "null", cookie: "better-auth.session_token=x" }, payload: {} });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("csrf_origin");
    await app.close();
  });
});
