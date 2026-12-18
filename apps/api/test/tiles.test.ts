import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { registerErrorHandlers } from "../src/errors.js";
import { registerTiles } from "../src/tiles.js";

async function build(fetchImpl: typeof fetch) {
  const app = Fastify();
  registerErrorHandlers(app);
  await registerTiles(app, fetchImpl);
  return app;
}

describe("tile proxy", () => {
  it("fetches only the allowlisted OSM host, with a contact-free UA, and caches", async () => {
    const f = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    const app = await build(f as unknown as typeof fetch);
    const r1 = await app.inject({ url: "/v1/tiles/3/4/5.png" });
    const r2 = await app.inject({ url: "/v1/tiles/3/4/5.png" });
    expect(r1.statusCode).toBe(200);
    expect(r1.headers["content-type"]).toBe("image/png");
    expect(r1.headers["cache-control"]).toContain("max-age=");
    expect(r2.statusCode).toBe(200);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://tile.openstreetmap.org/3/4/5.png");
    expect(JSON.stringify(init.headers)).toMatch(/SnapRemote/);
    await app.close();
  });

  it("rejects out-of-range and non-numeric coordinates without calling upstream", async () => {
    const f = vi.fn();
    const app = await build(f as unknown as typeof fetch);
    for (const u of ["/v1/tiles/20/0/0.png", "/v1/tiles/2/4/0.png", "/v1/tiles/a/0/0.png", "/v1/tiles/1/0/..%2Fx.png"]) {
      expect((await app.inject({ url: u })).statusCode, u).toBe(404);
    }
    expect(f).not.toHaveBeenCalled();
    await app.close();
  });
});
