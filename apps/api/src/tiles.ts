import { COUNTRY_BBOX, type DeliveryCountry } from "@snapremote/schemas";
import type { FastifyInstance } from "fastify";
import { ApiError } from "./errors.js";

/** The only upstream we will ever fetch from. Path is rebuilt from validated integers, never from user text. */
const UPSTREAM = "https://tile.openstreetmap.org";
/** OSM's tile usage policy asks for an identifying UA with a project URL. */
const USER_AGENT = "SnapRemote/1.0 (+https://github.com/naiemk/snapremote)";
const MAX_TILE_BYTES = 256 * 1024;
const NEGATIVE_TTL_MS = 60_000;
const MAX_NEGATIVE = 2000;
/** Below this zoom the whole world is allowed (a handful of tiles); from here on only enabled delivery countries. */
const BBOX_FROM_ZOOM = 8;

export interface TileOptions {
  fetchImpl?: typeof fetch;
  /** Codes of enabled delivery countries. Default: every country we know a bbox for. */
  enabledCountries?: () => Promise<ReadonlySet<string>>;
  /** How long the enabled-country set is cached (default 60 s). */
  enabledTtlMs?: number;
  /** Max tracked client IPs before the oldest are evicted (default 10 000). */
  maxBuckets?: number;
  /** Total cached bytes (default 32 MB). */
  cacheBytes?: number;
  /** Tiles per minute per IP (default 120). */
  perMinute?: number;
  /** Concurrent upstream fetches (default 4). */
  maxUpstream?: number;
  /** How long a request may queue for an upstream slot before 503 (default 3 s). */
  queueTimeoutMs?: number;
}

/** Tile bounds [minLat, maxLat, minLng, maxLng] for slippy-map z/x/y. */
function tileBounds(z: number, x: number, y: number): [number, number, number, number] {
  const n = 2 ** z;
  const lat = (yy: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * yy) / n))) * 180) / Math.PI;
  return [lat(y + 1), lat(y), (x / n) * 360 - 180, ((x + 1) / n) * 360 - 180];
}

async function intersectsEnabled(z: number, x: number, y: number, enabled: ReadonlySet<string>): Promise<boolean> {
  const [t0, t1, g0, g1] = tileBounds(z, x, y);
  return (Object.entries(COUNTRY_BBOX) as [DeliveryCountry, readonly number[]][]).some(
    ([code, [a0, a1, b0, b1]]) => enabled.has(code) && t0 <= a1! && t1 >= a0! && g0 <= b1! && g1 >= b0!,
  );
}

/**
 * GET /v1/tiles/:z/:x/:y: public OSM raster tile proxy for the address pin map. Validates z/x/y, fetches only from the
 * allowlisted host, and protects the upstream: per-IP rate limit, global upstream concurrency cap with a bounded queue,
 * in-flight dedup, delivery-country bbox gate at high zoom, a byte-bounded LRU cache and a short negative cache.
 * Not in the route registry: it serves binary data, is read-only and unauthenticated (same pattern as media-http).
 * State is per app instance.
 */
export async function registerTiles(app: FastifyInstance, opts: TileOptions = {}): Promise<void> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const maxBytes = opts.cacheBytes ?? 32 * 1024 * 1024;
  const perMinute = opts.perMinute ?? 120;
  const maxUpstream = opts.maxUpstream ?? 4;
  const queueTimeoutMs = opts.queueTimeoutMs ?? 3000;
  const enabledLoader = opts.enabledCountries ?? (async () => new Set(Object.keys(COUNTRY_BBOX)));
  const enabledTtlMs = opts.enabledTtlMs ?? 60_000;
  const maxBuckets = opts.maxBuckets ?? 10_000;

  // Enabled-country set: cached with a TTL, shared by concurrent callers; on a DB error serve the last known set, else 503.
  let enabledSet: ReadonlySet<string> | null = null;
  let enabledAt = 0;
  let enabledLoad: Promise<ReadonlySet<string>> | null = null;
  const enabledFn = async (): Promise<ReadonlySet<string>> => {
    if (enabledSet && Date.now() - enabledAt < enabledTtlMs) return enabledSet;
    enabledLoad ??= enabledLoader()
      .then((set) => {
        enabledSet = set;
        enabledAt = Date.now();
        return set;
      })
      .finally(() => {
        enabledLoad = null;
      });
    try {
      return await enabledLoad;
    } catch {
      if (enabledSet) return enabledSet;
      throw new ApiError(503, "tile_unavailable", "Map tiles are temporarily unavailable");
    }
  };

  const cache = new Map<string, Buffer>(); // insertion order = recency (re-inserted on hit)
  let cacheTotal = 0;
  const negative = new Map<string, number>();
  const inflight = new Map<string, Promise<Buffer>>();
  const buckets = new Map<string, { tokens: number; at: number }>();
  let active = 0;
  const waiters: (() => void)[] = [];

  const remember = (key: string, buf: Buffer) => {
    cache.set(key, buf);
    cacheTotal += buf.length;
    for (const [k, v] of cache) {
      if (cacheTotal <= maxBytes) break;
      cache.delete(k);
      cacheTotal -= v.length;
    }
  };

  const takeToken = (ip: string): boolean => {
    const now = Date.now();
    const b = buckets.get(ip) ?? { tokens: perMinute, at: now };
    b.tokens = Math.min(perMinute, b.tokens + ((now - b.at) * perMinute) / 60_000);
    b.at = now;
    const ok = b.tokens >= 1;
    if (ok) b.tokens -= 1;
    buckets.delete(ip); // re-insert as most recent
    buckets.set(ip, b);
    while (buckets.size > maxBuckets) buckets.delete(buckets.keys().next().value as string); // evict the oldest only
    return ok;
  };

  const acquire = (): Promise<void> => {
    if (active < maxUpstream) {
      active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const grant = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        const i = waiters.indexOf(grant);
        if (i >= 0) waiters.splice(i, 1);
        reject(new ApiError(503, "tile_busy", "Map tiles are busy, try again shortly"));
      }, queueTimeoutMs);
      waiters.push(grant);
    });
  };
  const release = () => {
    const next = waiters.shift();
    if (next) next(); // the slot passes straight to the next waiter
    else active -= 1;
  };

  async function fetchTile(key: string): Promise<Buffer> {
    await acquire();
    try {
      const res = await fetchImpl(`${UPSTREAM}/${key}.png`, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(8000) }).catch(() => null);
      if (res?.status === 404) {
        if (negative.size >= MAX_NEGATIVE) negative.clear();
        negative.set(key, Date.now() + NEGATIVE_TTL_MS);
        throw new ApiError(404, "not_found", "Tile not found");
      }
      if (!res || !res.ok) throw new ApiError(502, "tile_unavailable", "Map tile unavailable");
      if (Number(res.headers.get("content-length") ?? 0) > MAX_TILE_BYTES) throw new ApiError(502, "tile_unavailable", "Map tile unavailable");
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_TILE_BYTES) throw new ApiError(502, "tile_unavailable", "Map tile unavailable");
      remember(key, buf);
      return buf;
    } finally {
      release();
    }
  }

  app.get<{ Params: { z: string; x: string; y: string } }>("/v1/tiles/:z/:x/:y", { schema: { hide: true } }, async (req, reply) => {
    if (!takeToken(req.ip)) {
      reply.header("retry-after", "10");
      throw new ApiError(429, "rate_limited", "Too many map tiles requested, try again shortly");
    }
    const { z, x, y } = req.params;
    const yy = y.replace(/\.png$/, "");
    if (![z, x, yy].every((v) => /^\d{1,7}$/.test(v))) throw new ApiError(404, "not_found", "Tile not found");
    const [zn, xn, yn] = [Number(z), Number(x), Number(yy)];
    if (zn > 19 || xn >= 2 ** zn || yn >= 2 ** zn) throw new ApiError(404, "not_found", "Tile not found");
    if (zn >= BBOX_FROM_ZOOM && !(await intersectsEnabled(zn, xn, yn, await enabledFn()))) throw new ApiError(404, "not_found", "Tile not found");
    const key = `${zn}/${xn}/${yn}`;

    let buf = cache.get(key);
    if (buf) {
      cache.delete(key); // LRU: re-insert as most recent
      cache.set(key, buf);
    } else {
      const until = negative.get(key);
      if (until && until > Date.now()) throw new ApiError(404, "not_found", "Tile not found");
      let p = inflight.get(key);
      if (!p) {
        p = fetchTile(key).finally(() => inflight.delete(key));
        inflight.set(key, p);
      }
      buf = await p;
    }
    return reply.header("content-type", "image/png").header("cache-control", "public, max-age=604800, stale-while-revalidate=86400").send(buf);
  });
}
