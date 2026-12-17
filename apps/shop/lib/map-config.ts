/**
 * The ONE place the map tile source is configured. OSM raster tiles are fine for the beta;
 * swap this constant (and the attribution) when moving to a paid tile provider.
 */
export const MAP_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
export const MAP_ATTRIBUTION = "© OpenStreetMap contributors"
export const MAP_DEFAULT_CENTER: [number, number] = [0, 30]
