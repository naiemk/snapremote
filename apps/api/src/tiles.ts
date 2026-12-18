import type { FastifyInstance } from "fastify";
import { ApiError } from "./errors.js";

/** The only upstream we will ever fetch from. Path is rebuilt from validated integers, never from user text. */
const UPSTREAM = "https://tile.openstreetmap.org";
/** Generic, contact-free UA as the OSM tile usage policy asks for an identifying (but not personal) one. */
const USER_AGENT = "SnapRemote-tile-proxy/1.0";
const MAX_CACHE = 500;
const cache = new Map<string, Buffer>();

/**
 * GET /v1/tiles/:z/:x/:y: public OSM raster tile proxy for the address pin map. Validates z/x/y, fetches only from the
 * allowlisted host, caches in memory, and sets long cache headers so browsers and the edge absorb most traffic.
 */
export async function registerTiles(app: FastifyInstance, fetchImpl: typeof fetch = fetch): Promise<void> {
  app.get<{ Params: { z: string; x: string; y: string } }>("/v1/tiles/:z/:x/:y", { schema: { hide: true } }, async (req, reply) => {
    const { z, x, y } = req.params;
    const yy = y.replace(/\.png$/, "");
    if (![z, x, yy].every((v) => /^\d{1,7}$/.test(v))) throw new ApiError(404, "not_found", "Tile not found");
    const [zn, xn, yn] = [Number(z), Number(x), Number(yy)];
    if (zn > 19 || xn >= 2 ** zn || yn >= 2 ** zn) throw new ApiError(404, "not_found", "Tile not found");
    const key = `${zn}/${xn}/${yn}`;
    let buf = cache.get(key);
    if (!buf) {
      const res = await fetchImpl(`${UPSTREAM}/${key}.png`, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(8000) }).catch(() => null);
      if (!res || !res.ok) throw new ApiError(res?.status === 404 ? 404 : 502, "tile_unavailable", "Map tile unavailable");
      buf = Buffer.from(await res.arrayBuffer());
      if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
      cache.set(key, buf);
    }
    return reply.header("content-type", "image/png").header("cache-control", "public, max-age=604800, stale-while-revalidate=86400").send(buf);
  });
}
