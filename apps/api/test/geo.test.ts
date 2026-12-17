import { describe, expect, it } from "vitest";
import { pointInGeoPolygon } from "../src/geo.js";

const square = [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] as [number, number][][];
const hole = [...square, [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]] as [number, number][][];

describe("pointInGeoPolygon", () => {
  it("inside / outside (lng,lat order)", () => {
    expect(pointInGeoPolygon({ type: "Polygon", coordinates: square }, 5, 5)).toBe(true);
    expect(pointInGeoPolygon({ type: "Polygon", coordinates: square }, 5, 15)).toBe(false);
  });
  it("holes are excluded", () => {
    expect(pointInGeoPolygon({ type: "Polygon", coordinates: hole }, 5, 5)).toBe(false);
    expect(pointInGeoPolygon({ type: "Polygon", coordinates: hole }, 2, 2)).toBe(true);
  });
  it("multipolygon", () => {
    const far = [[[20, 20], [30, 20], [30, 30], [20, 30], [20, 20]]] as [number, number][][];
    const mp = { type: "MultiPolygon" as const, coordinates: [square, far] };
    expect(pointInGeoPolygon(mp, 25, 25)).toBe(true);
    expect(pointInGeoPolygon(mp, 15, 15)).toBe(false);
  });
});
