import { COUNTRY_BBOX } from "@snapremote/schemas/addresses"
/**
 * The ONE place the map tile source is configured. OSM raster tiles are fine for the beta;
 * swap this constant (and the attribution) when moving to a paid tile provider.
 */
/** Our own tile proxy (apps/api/src/tiles.ts): cached, allowlisted upstream, no client IPs sent to OSM. */
export const MAP_TILE_URL = "/v1/tiles/{z}/{x}/{y}.png"
export const MAP_ATTRIBUTION = "© OpenStreetMap contributors"
export const MAP_DEFAULT_CENTER: [number, number] = [0, 30]

const CITY_CENTER: Record<string, [number, number]> = {
  "New York": [-74.0, 40.71], "Los Angeles": [-118.24, 34.05], "Chicago": [-87.63, 41.88], "Houston": [-95.37, 29.76], "Phoenix": [-112.07, 33.45], "Philadelphia": [-75.17, 39.95],
  "Toronto": [-79.38, 43.65], "Montréal": [-73.57, 45.5], "Vancouver": [-123.12, 49.28], "Calgary": [-114.07, 51.05], "Edmonton": [-113.49, 53.55], "Ottawa": [-75.7, 45.42],
  "Stockholm": [18.07, 59.33], "Göteborg": [11.97, 57.71], "Malmö": [13.0, 55.6], "Uppsala": [17.64, 59.86], "Linköping": [15.62, 58.41], "Örebro": [15.21, 59.27],
  "Dubai": [55.27, 25.2], "Abu Dhabi": [54.37, 24.45], "Sharjah": [55.41, 25.35], "Ajman": [55.51, 25.41], "Ras Al Khaimah": [55.98, 25.79], "Fujairah": [56.33, 25.12],
  "Tehran": [51.39, 35.69], "Mashhad": [59.6, 36.3], "Isfahan": [51.67, 32.65], "Shiraz": [52.53, 29.59], "Tabriz": [46.29, 38.08], "Karaj": [50.99, 35.84],
  "İstanbul": [28.98, 41.01], "Ankara": [32.85, 39.93], "İzmir": [27.14, 38.42], "Bursa": [29.06, 40.19], "Antalya": [30.71, 36.9], "Adana": [35.32, 37.0],
}

/** Where the map opens: the chosen city when we know it, else the middle of the country. Never a global default. */
export function mapView(country: keyof typeof COUNTRY_BBOX | undefined, city?: string | null): { center: [number, number]; zoom: number } {
  const c = city ? CITY_CENTER[city] : undefined
  if (c) return { center: c, zoom: 11 }
  if (country) {
    const [la0, la1, ln0, ln1] = COUNTRY_BBOX[country]
    return { center: [(ln0 + ln1) / 2, (la0 + la1) / 2], zoom: country === "US" || country === "CA" ? 3 : country === "AE" ? 6 : 5 }
  }
  return { center: MAP_DEFAULT_CENTER, zoom: 2 }
}
