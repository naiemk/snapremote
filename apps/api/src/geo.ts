type Ring = [number, number][];
export type GeoPolygon =
  | { type: "Polygon"; coordinates: Ring[] }
  | { type: "MultiPolygon"; coordinates: Ring[][] };

function inRing(ring: Ring, lng: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inPolygon(rings: Ring[], lng: number, lat: number): boolean {
  const [outer, ...holes] = rings;
  return !!outer && inRing(outer, lng, lat) && !holes.some((h) => inRing(h, lng, lat));
}

/** Point-in-polygon for GeoJSON Polygon / MultiPolygon ([lng, lat] positions, holes supported). */
export function pointInGeoPolygon(poly: GeoPolygon, lat: number, lng: number): boolean {
  return poly.type === "Polygon" ? inPolygon(poly.coordinates, lng, lat) : poly.coordinates.some((p) => inPolygon(p, lng, lat));
}
