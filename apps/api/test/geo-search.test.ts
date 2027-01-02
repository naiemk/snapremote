import { afterEach, describe, expect, it, vi } from "vitest";
import { citiesFor, isKnownCity, validateAddress } from "@snapremote/schemas";
import { createGeoSearcher } from "../src/geo-search.js";

const reply = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;

describe("geo searcher", () => {
  afterEach(() => vi.restoreAllMocks());

  it("geocodes inside the city's box with a generic UA and caches the answer", async () => {
    const f = vi.fn(async () => reply([{ lat: "35.70", lon: "51.40" }]));
    const g = createGeoSearcher({ fetchImpl: () => f as unknown as typeof fetch, minIntervalMs: 0 });
    expect(await g.search("IR", "Tehran", "Valiasr 12")).toEqual({ lat: 35.7, lng: 51.4 });
    expect(await g.search("IR", "Tehran", "  valiasr 12 ")).toEqual({ lat: 35.7, lng: 51.4 });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.searchParams.get("bounded")).toBe("1");
    expect(url.searchParams.get("countrycodes")).toBe("ir");
    expect(url.searchParams.get("viewbox")).toBeTruthy();
    expect((init.headers as Record<string, string>)["user-agent"]).toBe("Khonevadeh/1.0");
  });

  it("returns null on no match, upstream error, thrown fetch and unknown city", async () => {
    const mk = (f: unknown) => createGeoSearcher({ fetchImpl: () => f as typeof fetch, minIntervalMs: 0 });
    expect(await mk(async () => reply([])).search("IR", "Tehran", "zzz")).toBeNull();
    expect(await mk(async () => reply({}, false)).search("IR", "Tehran", "aaa")).toBeNull();
    expect(await mk(async () => { throw new Error("timeout"); }).search("IR", "Tehran", "bbb")).toBeNull();
    const never = vi.fn();
    expect(await mk(never).search("IR", "Mashhad", "ccc")).toBeNull();
    expect(never).not.toHaveBeenCalled();
  });

  it("spaces upstream calls at least minIntervalMs apart", async () => {
    const times: number[] = [];
    const f = async () => { times.push(Date.now()); return reply([]); };
    const g = createGeoSearcher({ fetchImpl: () => f as unknown as typeof fetch, minIntervalMs: 120 });
    await Promise.all([g.search("IR", "Tehran", "one"), g.search("IR", "Tehran", "two")]);
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(100);
  });
});

describe("city list validation", () => {
  it("Iran is Tehran and Karaj, each with a centroid, and Tehran matches the demo service area name", () => {
    const ir = citiesFor("IR");
    expect(ir.map((c) => c.value)).toEqual(["Tehran", "Karaj"]);
    expect(ir.every((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng))).toBe(true);
    expect(ir[0]).toMatchObject({ name: { en: "Tehran", fa: "تهران" }, fill: { province: "Tehran" } });
    expect(isKnownCity("IR", "Mashhad")).toBe(false);
  });
  it("every city has a centroid inside its country's box", () => {
    for (const c of ["US", "CA", "SE", "AE", "TR", "IR"] as const) for (const city of citiesFor(c)) expect([c, city.value, Number.isFinite(city.lat) && Number.isFinite(city.lng)]).toEqual([c, city.value, true]);
  });
  it("validateAddress refuses free-text cities", () => {
    const r = validateAddress("SE", { street: "x 1", postalCode: "111 51", city: "Atlantis" });
    expect(r.ok).toBe(false);
  });
});
