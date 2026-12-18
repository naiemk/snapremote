/**
 * The ONE place the map tile source is configured. OSM raster tiles are fine for the beta;
 * swap this constant (and the attribution) when moving to a paid tile provider.
 */
/** Our own tile proxy (apps/api/src/tiles.ts): cached, allowlisted upstream, no client IPs sent to OSM. */
export const MAP_TILE_URL = "/v1/tiles/{z}/{x}/{y}.png"
export const MAP_ATTRIBUTION = "© OpenStreetMap contributors"
export const MAP_DEFAULT_CENTER: [number, number] = [0, 30]
