import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { registerErrorHandlers } from "../src/errors.js";
import { registerTiles, type TileOptions } from "../src/tiles.js";

async function build(fetchImpl: unknown, opts: Omit<TileOptions, "fetchImpl"> = {}) {
  const app = Fastify();
  registerErrorHandlers(app);
  await registerTiles(app, { fetchImpl: fetchImpl as typeof fetch, ...opts });
  return app;
}
const png = (n = 3) => new Response(new Uint8Array(n).fill(1), { status: 200 });
const get = (app: Awaited<ReturnType<typeof build>>, url: string, remoteAddress?: string) => app.inject({ url, remoteAddress });

describe("tile proxy", () => {
  it("fetches only the allowlisted OSM host, with an identifying UA, and caches", async () => {
    const f = vi.fn(async () => png());
    const app = await build(f);
    const r1 = await get(app, "/v1/tiles/3/4/5.png");
    const r2 = await get(app, "/v1/tiles/3/4/5.png");
    expect(r1.statusCode).toBe(200);
    expect(r1.headers["content-type"]).toBe("image/png");
    expect(r1.headers["cache-control"]).toContain("max-age=");
    expect(r2.statusCode).toBe(200);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://tile.openstreetmap.org/3/4/5.png");
    expect(JSON.stringify(init.headers)).toContain("https://github.com/naiemk/snapremote");
    await app.close();
  });

  it("rejects out-of-range and non-numeric coordinates without calling upstream", async () => {
    const f = vi.fn();
    const app = await build(f);
    for (const u of ["/v1/tiles/20/0/0.png", "/v1/tiles/2/4/0.png", "/v1/tiles/a/0/0.png", "/v1/tiles/1/0/..%2Fx.png"]) {
      expect((await get(app, u)).statusCode, u).toBe(404);
    }
    expect(f).not.toHaveBeenCalled();
    await app.close();
  });

  it("maps upstream 404 to 404 and 5xx or network failure to 502, and does not cache errors", async () => {
    const f = vi.fn(async () => new Response("x", { status: 503 }));
    const app = await build(f);
    expect((await get(app, "/v1/tiles/3/1/1.png")).statusCode).toBe(502);
    expect((await get(app, "/v1/tiles/3/1/1.png")).statusCode).toBe(502);
    expect(f).toHaveBeenCalledTimes(2); // the failure was not cached
    f.mockImplementation(async () => { throw new Error("down"); });
    expect((await get(app, "/v1/tiles/3/1/2.png")).statusCode).toBe(502);
    f.mockImplementation(async () => png());
    expect((await get(app, "/v1/tiles/3/1/1.png")).statusCode).toBe(200); // recovers
    await app.close();
  });

  it("upstream 404 is 404 and briefly negative-cached", async () => {
    const f = vi.fn(async () => new Response("", { status: 404 }));
    const app = await build(f);
    expect((await get(app, "/v1/tiles/3/2/2.png")).statusCode).toBe(404);
    expect((await get(app, "/v1/tiles/3/2/2.png")).statusCode).toBe(404);
    expect(f).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it("rejects an oversize upstream body with 502 and does not cache it", async () => {
    const f = vi.fn(async () => png(256 * 1024 + 1));
    const app = await build(f);
    expect((await get(app, "/v1/tiles/3/3/3.png")).statusCode).toBe(502);
    expect((await get(app, "/v1/tiles/3/3/3.png")).statusCode).toBe(502);
    expect(f).toHaveBeenCalledTimes(2);
    await app.close();
  });

  it("evicts least-recently-used tiles once the byte budget is exceeded", async () => {
    const f = vi.fn(async () => png(3));
    const app = await build(f, { cacheBytes: 7 }); // room for two 3-byte tiles
    await get(app, "/v1/tiles/3/0/0.png"); // a
    await get(app, "/v1/tiles/3/0/1.png"); // b
    await get(app, "/v1/tiles/3/0/0.png"); // hit a: now most recent
    await get(app, "/v1/tiles/3/0/2.png"); // c evicts b
    expect(f).toHaveBeenCalledTimes(3);
    await get(app, "/v1/tiles/3/0/0.png"); // a still cached
    expect(f).toHaveBeenCalledTimes(3);
    await get(app, "/v1/tiles/3/0/1.png"); // b was evicted
    expect(f).toHaveBeenCalledTimes(4);
    await app.close();
  });

  it("rate limits per IP with 429, other IPs unaffected", async () => {
    const f = vi.fn(async () => png());
    const app = await build(f, { perMinute: 3 });
    for (let i = 0; i < 3; i++) expect((await get(app, "/v1/tiles/3/0/0.png", "10.0.0.1")).statusCode).toBe(200);
    const limited = await get(app, "/v1/tiles/3/0/0.png", "10.0.0.1");
    expect(limited.statusCode).toBe(429);
    expect(limited.headers["retry-after"]).toBeDefined();
    expect((await get(app, "/v1/tiles/3/0/0.png", "10.0.0.2")).statusCode).toBe(200);
    await app.close();
  });

  it("shares one upstream fetch between concurrent requests for the same tile", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const f = vi.fn(async () => { await gate; return png(); });
    const app = await build(f);
    const all = Promise.all([1, 2, 3, 4, 5].map(() => get(app, "/v1/tiles/4/5/6.png")));
    await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    release();
    const rs = await all;
    expect(rs.map((r) => r.statusCode)).toEqual([200, 200, 200, 200, 200]);
    expect(f).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it("caps concurrent upstream fetches and answers 503 when the queue wait times out", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const f = vi.fn(async () => { await gate; return png(); });
    const app = await build(f, { maxUpstream: 1, queueTimeoutMs: 50 });
    const first = get(app, "/v1/tiles/4/0/0.png");
    await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    expect((await get(app, "/v1/tiles/4/0/1.png")).statusCode).toBe(503);
    expect(f).toHaveBeenCalledTimes(1);
    release();
    expect((await first).statusCode).toBe(200);
    await app.close();
  });

  it("at high zoom only serves tiles that intersect an enabled delivery country", async () => {
    const f = vi.fn(async () => png());
    const enabled = new Set(["SE"]);
    const app = await build(f, { enabledCountries: async () => enabled });
    expect((await get(app, "/v1/tiles/10/563/299.png")).statusCode).toBe(200); // Stockholm
    expect((await get(app, "/v1/tiles/10/100/500.png")).statusCode).toBe(404); // open ocean
    expect((await get(app, "/v1/tiles/10/655/400.png")).statusCode).toBe(404); // Tehran, IR not enabled
    expect(f).toHaveBeenCalledTimes(1);
    expect((await get(app, "/v1/tiles/2/0/0.png")).statusCode).toBe(200); // low zoom is unrestricted
    await app.close();
  });

  it("loads the enabled countries once per TTL across many high-zoom requests", async () => {
    const f = vi.fn(async () => png());
    const loader = vi.fn(async () => new Set(["SE"]) as ReadonlySet<string>);
    const app = await build(f, { enabledCountries: loader, perMinute: 1000 });
    for (let i = 0; i < 10; i++) await get(app, `/v1/tiles/10/${550 + i}/${300 + i}.png`);
    expect(loader).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it("on a loader failure serves the last known set, or 503 when there is none", async () => {
    const f = vi.fn(async () => png());
    const fresh = await build(f, { enabledCountries: async () => { throw new Error("db down"); } });
    expect((await get(fresh, "/v1/tiles/10/550/300.png")).statusCode).toBe(503);
    await fresh.close();

    let fail = false;
    const app = await build(f, {
      enabledTtlMs: 0,
      enabledCountries: async () => {
        if (fail) throw new Error("db down");
        return new Set(["SE"]);
      },
    });
    expect((await get(app, "/v1/tiles/10/655/400.png")).statusCode).toBe(404); // Tehran, IR not enabled
    fail = true;
    expect((await get(app, "/v1/tiles/10/655/400.png")).statusCode).toBe(404); // still gated from the stale set, not 500/503
    await app.close();
  });

  it("evicts the oldest rate-limit buckets and keeps recent IPs limited", async () => {
    const f = vi.fn(async () => png());
    const app = await build(f, { perMinute: 1, maxBuckets: 3 });
    expect((await get(app, "/v1/tiles/3/4/5.png", "10.0.0.1")).statusCode).toBe(200);
    expect((await get(app, "/v1/tiles/3/4/5.png", "10.0.0.1")).statusCode).toBe(429);
    for (const ip of ["10.0.0.2", "10.0.0.3", "10.0.0.4"]) await get(app, "/v1/tiles/3/4/5.png", ip);
    // 10.0.0.1 was oldest and got evicted (fresh bucket); the most recent IP is still limited
    expect((await get(app, "/v1/tiles/3/4/5.png", "10.0.0.4")).statusCode).toBe(429);
    expect((await get(app, "/v1/tiles/3/4/5.png", "10.0.0.1")).statusCode).toBe(200);
    await app.close();
  });
});
