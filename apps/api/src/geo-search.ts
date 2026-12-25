import { citiesFor, type DeliveryCountry } from "@snapremote/schemas";

const UPSTREAM = "https://nominatim.openstreetmap.org/search";
const USER_AGENT = "SnapRemote/1.0";
/** Half-width of the search box around the city centre, in degrees (about 28 km N-S). */
const BOX_DEG = 0.25;

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface GeoSearcherOptions {
  fetchImpl?: () => typeof fetch;
  /** Nominatim policy: at most one request per second, globally (default 1000). */
  minIntervalMs?: number;
  timeoutMs?: number;
  cacheSize?: number;
  /** Requests allowed to wait for the 1/s slot before new ones give up with null (default 3). */
  maxQueue?: number;
}

/** Server-side Nominatim lookup: serialised at 1 request/s, LRU cached, bounded to the city's box, 3 s timeout, never throws. */
export function createGeoSearcher(opts: GeoSearcherOptions = {}) {
  const getFetch = opts.fetchImpl ?? (() => globalThis.fetch);
  const minInterval = opts.minIntervalMs ?? 1000;
  const timeoutMs = opts.timeoutMs ?? 3000;
  const cacheSize = opts.cacheSize ?? 500;
  const maxQueue = opts.maxQueue ?? 3;
  const cache = new Map<string, GeoPoint | null>();
  let nextSlot = 0;
  let waiting = 0;

  const remember = (key: string, v: GeoPoint | null) => {
    cache.delete(key);
    cache.set(key, v);
    if (cache.size > cacheSize) cache.delete(cache.keys().next().value as string);
  };

  async function waitForSlot(): Promise<boolean> {
    const now = Date.now();
    const at = Math.max(now, nextSlot);
    if (at - now > maxQueue * minInterval) return false;
    nextSlot = at + minInterval;
    if (at > now) {
      waiting++;
      await new Promise((r) => setTimeout(r, at - now));
      waiting--;
    }
    return true;
  }

  async function search(country: DeliveryCountry, city: string, q: string): Promise<GeoPoint | null> {
    const centre = citiesFor(country).find((c) => c.value === city);
    if (!centre) return null;
    const key = `${country}|${city}|${q.trim().toLowerCase()}`;
    if (cache.has(key)) {
      const hit = cache.get(key)!;
      remember(key, hit);
      return hit;
    }
    try {
      if (!(await waitForSlot())) return null;
      const url = new URL(UPSTREAM);
      url.searchParams.set("q", `${q}, ${city}`);
      url.searchParams.set("format", "jsonv2");
      url.searchParams.set("limit", "1");
      url.searchParams.set("countrycodes", country.toLowerCase());
      url.searchParams.set("viewbox", [centre.lng - BOX_DEG, centre.lat + BOX_DEG, centre.lng + BOX_DEG, centre.lat - BOX_DEG].join(","));
      url.searchParams.set("bounded", "1");
      const res = await getFetch()(url, { headers: { "user-agent": USER_AGENT, accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) return null;
      const rows = (await res.json()) as { lat?: string; lon?: string }[];
      const lat = Number(rows[0]?.lat);
      const lng = Number(rows[0]?.lon);
      const point = Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
      remember(key, point);
      return point;
    } catch {
      return null;
    }
  }

  return { search, get queued() { return waiting; }, get cached() { return cache.size; } };
}

export const geoSearcher = createGeoSearcher();
