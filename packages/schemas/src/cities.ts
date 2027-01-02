import { z } from "zod";
import { COUNTRY_BBOX, TR_PROVINCES, type DeliveryCountry } from "./addresses.js";
import { countryCodeSchema } from "./commerce.js";
import { defineRoute } from "./route.js";

/**
 * Cities per delivery country for the address step. Service areas are polygons, not cities, so this is a static list:
 * big cities first as "popular" (the chips on the new-address page), then the rest for the searchable dropdown.
 * `field` is the address field the city fills (AE: emirate, TR: province); `fill` pre-sets a related field (US state, IR province).
 */
export const cityDtoSchema = z.object({
  /** Stored value for `field`; stable and English (Turkish for TR). */
  value: z.string(),
  /** Localized names; clients fall back to `en`. */
  name: z.record(z.string(), z.string()),
  /** 1-based rank among the popular cities; null for the rest. */
  popular: z.number().int().positive().nullable(),
  field: z.string(),
  fill: z.record(z.string(), z.string()),
  /** City centre, for opening the pin map. */
  lat: z.number(),
  lng: z.number(),
});
export type CityDto = z.infer<typeof cityDtoSchema>;

export const listCitiesRoute = defineRoute({
  name: "list_cities",
  method: "GET",
  path: "/v1/cities",
  input: z.object({ countryCode: countryCodeSchema }),
  output: z.object({ cities: z.array(cityDtoSchema) }),
  scope: "public",
});

/** Geocode a typed address inside the chosen city, to move the pin map. Never an error: no match is `point: null`. */
export const geoSearchRoute = defineRoute({
  name: "geo_search",
  method: "GET",
  path: "/v1/geo/search",
  input: z.object({ country: countryCodeSchema, city: z.string().trim().min(1).max(120), q: z.string().trim().min(2).max(240) }),
  output: z.object({ point: z.object({ lat: z.number(), lng: z.number() }).nullable() }),
  scope: "public",
});

type Row = readonly [value: string, fill: string, fa?: string];
type Spec = { field: string; popular: readonly string[]; rows: readonly Row[]; fa?: Record<string, string> };

const US: Spec = {
  field: "city",
  popular: ["New York", "Los Angeles", "Chicago", "Houston", "Phoenix", "Philadelphia"],
  rows: [
    ["New York", "NY", "نیویورک"], ["Los Angeles", "CA", "لس‌آنجلس"], ["Chicago", "IL", "شیکاگو"], ["Houston", "TX", "هیوستون"], ["Phoenix", "AZ", "فینیکس"],
    ["Philadelphia", "PA", "فیلادلفیا"], ["San Antonio", "TX"], ["San Diego", "CA", "سن‌دیگو"], ["Dallas", "TX", "دالاس"], ["San Jose", "CA"], ["Austin", "TX"],
    ["Jacksonville", "FL"], ["Fort Worth", "TX"], ["Columbus", "OH"], ["Charlotte", "NC"], ["San Francisco", "CA", "سان‌فرانسیسکو"], ["Indianapolis", "IN"],
    ["Seattle", "WA", "سیاتل"], ["Denver", "CO"], ["Washington", "DC", "واشینگتن"], ["Boston", "MA", "بوستون"], ["Nashville", "TN"], ["Detroit", "MI"],
    ["Portland", "OR"], ["Las Vegas", "NV"], ["Memphis", "TN"], ["Baltimore", "MD"], ["Atlanta", "GA"], ["Miami", "FL", "میامی"], ["Minneapolis", "MN"],
  ],
};
const CA: Spec = {
  field: "city",
  popular: ["Toronto", "Montréal", "Vancouver", "Calgary", "Edmonton", "Ottawa"],
  rows: [
    ["Toronto", "ON", "تورنتو"], ["Montréal", "QC", "مونترال"], ["Vancouver", "BC", "ونکوور"], ["Calgary", "AB", "کلگری"], ["Edmonton", "AB"], ["Ottawa", "ON", "اتاوا"],
    ["Winnipeg", "MB"], ["Québec", "QC"], ["Hamilton", "ON"], ["Kitchener", "ON"], ["London", "ON"], ["Victoria", "BC"], ["Halifax", "NS"],
    ["Oshawa", "ON"], ["Windsor", "ON"], ["Saskatoon", "SK"], ["Regina", "SK"], ["Mississauga", "ON"], ["Brampton", "ON"], ["Surrey", "BC"], ["Richmond Hill", "ON"],
  ],
};
const SE: Spec = {
  field: "city",
  popular: ["Stockholm", "Göteborg", "Malmö", "Uppsala", "Linköping", "Örebro"],
  rows: [
    ["Stockholm", "", "استکهلم"], ["Göteborg", "", "گوتنبرگ"], ["Malmö", "", "مالمو"], ["Uppsala", ""], ["Linköping", ""], ["Örebro", ""], ["Västerås", ""], ["Helsingborg", ""],
    ["Norrköping", ""], ["Jönköping", ""], ["Umeå", ""], ["Lund", ""], ["Borås", ""], ["Sundsvall", ""], ["Gävle", ""], ["Eskilstuna", ""], ["Södertälje", ""],
    ["Karlstad", ""], ["Täby", ""], ["Växjö", ""], ["Halmstad", ""], ["Luleå", ""], ["Trollhättan", ""], ["Östersund", ""], ["Kalmar", ""], ["Kristianstad", ""],
  ],
};
const AE: Spec = {
  field: "emirate",
  popular: ["Dubai", "Abu Dhabi", "Sharjah", "Ajman", "Ras Al Khaimah", "Fujairah"],
  rows: [
    ["Dubai", "", "دبی"], ["Abu Dhabi", "", "ابوظبی"], ["Sharjah", "", "شارجه"], ["Ajman", "", "عجمان"], ["Ras Al Khaimah", "", "راس‌الخیمه"],
    ["Fujairah", "", "فجیره"], ["Umm Al Quwain", "", "ام‌القیوین"],
  ],
};
/** Iran: Tehran and Karaj for now. Add rows here (and a centroid below) to open more cities; everything else follows the list. */
const IR: Spec = {
  field: "city",
  popular: ["Tehran", "Karaj"],
  rows: [["Tehran", "Tehran", "تهران"], ["Karaj", "Alborz", "کرج"]],
};
const TR_POPULAR = ["İstanbul", "Ankara", "İzmir", "Bursa", "Antalya", "Adana"];
const TR: Spec = {
  field: "province",
  popular: TR_POPULAR,
  // Lazy: addresses.ts imports this module for validation, so TR_PROVINCES may not be initialised at load.
  get rows(): readonly Row[] {
    return TR_PROVINCES.map((p): Row => [p, ""]);
  },
  fa: { "İstanbul": "استانبول", Ankara: "آنکارا", "İzmir": "ازمیر", Bursa: "بورسا", Antalya: "آنتالیا", Adana: "آدانا" },
};

/** Lazy (see TR rows): fallback centre when a city has no centroid. */
function countryCentre(c: DeliveryCountry): readonly [number, number] {
  const [la0, la1, ln0, ln1] = COUNTRY_BBOX[c];
  return [(la0 + la1) / 2, (ln0 + ln1) / 2];
}

const SPECS: Record<DeliveryCountry, Spec> = { US, CA, SE, AE, TR, IR };

/** City centres [lat, lng], by stored value. */
const CENTROIDS: Record<DeliveryCountry, Record<string, readonly [number, number]>> = {
  US: {
    "New York": [40.71, -74.0], "Los Angeles": [34.05, -118.24], Chicago: [41.88, -87.63], Houston: [29.76, -95.37], Phoenix: [33.45, -112.07], Philadelphia: [39.95, -75.17],
    "San Antonio": [29.42, -98.49], "San Diego": [32.72, -117.16], Dallas: [32.78, -96.8], "San Jose": [37.34, -121.89], Austin: [30.27, -97.74], Jacksonville: [30.33, -81.66],
    "Fort Worth": [32.75, -97.33], Columbus: [39.96, -83.0], Charlotte: [35.23, -80.84], "San Francisco": [37.77, -122.42], Indianapolis: [39.77, -86.16], Seattle: [47.61, -122.33],
    Denver: [39.74, -104.99], Washington: [38.91, -77.04], Boston: [42.36, -71.06], Nashville: [36.16, -86.78], Detroit: [42.33, -83.05], Portland: [45.52, -122.68],
    "Las Vegas": [36.17, -115.14], Memphis: [35.15, -90.05], Baltimore: [39.29, -76.61], Atlanta: [33.75, -84.39], Miami: [25.76, -80.19], Minneapolis: [44.98, -93.27],
  },
  CA: {
    Toronto: [43.65, -79.38], "Montréal": [45.5, -73.57], Vancouver: [49.28, -123.12], Calgary: [51.05, -114.07], Edmonton: [53.55, -113.49], Ottawa: [45.42, -75.7],
    Winnipeg: [49.9, -97.14], "Québec": [46.81, -71.21], Hamilton: [43.26, -79.87], Kitchener: [43.45, -80.49], London: [42.98, -81.25], Victoria: [48.43, -123.37],
    Halifax: [44.65, -63.58], Oshawa: [43.9, -78.85], Windsor: [42.32, -83.04], Saskatoon: [52.13, -106.67], Regina: [50.45, -104.62], Mississauga: [43.59, -79.64],
    Brampton: [43.73, -79.76], Surrey: [49.19, -122.85], "Richmond Hill": [43.88, -79.44],
  },
  SE: {
    Stockholm: [59.33, 18.07], "Göteborg": [57.71, 11.97], "Malmö": [55.6, 13.0], Uppsala: [59.86, 17.64], "Linköping": [58.41, 15.62], "Örebro": [59.27, 15.21],
    "Västerås": [59.61, 16.55], Helsingborg: [56.05, 12.69], "Norrköping": [58.59, 16.18], "Jönköping": [57.78, 14.16], "Umeå": [63.83, 20.26], Lund: [55.7, 13.19],
    "Borås": [57.72, 12.94], Sundsvall: [62.39, 17.31], "Gävle": [60.67, 17.14], Eskilstuna: [59.37, 16.51], "Södertälje": [59.2, 17.63], Karlstad: [59.38, 13.5],
    "Täby": [59.44, 18.07], "Växjö": [56.88, 14.81], Halmstad: [56.67, 12.86], "Luleå": [65.58, 22.15], "Trollhättan": [58.28, 12.29], "Östersund": [63.18, 14.64],
    Kalmar: [56.66, 16.36], Kristianstad: [56.03, 14.16],
  },
  AE: {
    Dubai: [25.2, 55.27], "Abu Dhabi": [24.45, 54.37], Sharjah: [25.35, 55.41], Ajman: [25.41, 55.51], "Ras Al Khaimah": [25.79, 55.98], Fujairah: [25.12, 56.33], "Umm Al Quwain": [25.56, 55.55],
  },
  IR: { Tehran: [35.69, 51.39], Karaj: [35.84, 50.99] },
  TR: {
    Adana: [37.0, 35.32], "Adıyaman": [37.76, 38.28], Afyonkarahisar: [38.76, 30.54], "Ağrı": [39.72, 43.05], Amasya: [40.65, 35.83], Ankara: [39.93, 32.85], Antalya: [36.9, 30.71],
    Artvin: [41.18, 41.82], "Aydın": [37.85, 27.84], "Balıkesir": [39.65, 27.89], Bilecik: [40.14, 29.98], "Bingöl": [38.88, 40.5], Bitlis: [38.4, 42.11], Bolu: [40.73, 31.61],
    Burdur: [37.72, 30.29], Bursa: [40.19, 29.06], "Çanakkale": [40.15, 26.41], "Çankırı": [40.6, 33.62], "Çorum": [40.55, 34.95], Denizli: [37.78, 29.09],
    "Diyarbakır": [37.91, 40.24], Edirne: [41.68, 26.56], "Elazığ": [38.67, 39.22], Erzincan: [39.75, 39.49], Erzurum: [39.9, 41.27], "Eskişehir": [39.78, 30.52],
    Gaziantep: [37.07, 37.38], Giresun: [40.91, 38.39], "Gümüşhane": [40.46, 39.48], "Hakkâri": [37.57, 43.74], Hatay: [36.2, 36.16], Isparta: [37.76, 30.55],
    Mersin: [36.8, 34.64], "İstanbul": [41.01, 28.98], "İzmir": [38.42, 27.14], Kars: [40.6, 43.1], Kastamonu: [41.39, 33.78], Kayseri: [38.72, 35.49],
    "Kırklareli": [41.74, 27.22], "Kırşehir": [39.15, 34.16], Kocaeli: [40.77, 29.94], Konya: [37.87, 32.48], "Kütahya": [39.42, 29.98], Malatya: [38.35, 38.31],
    Manisa: [38.61, 27.43], "Kahramanmaraş": [37.58, 36.94], Mardin: [37.31, 40.74], "Muğla": [37.22, 28.36], "Muş": [38.74, 41.49], "Nevşehir": [38.62, 34.71],
    "Niğde": [37.97, 34.68], Ordu: [40.98, 37.88], Rize: [41.02, 40.52], Sakarya: [40.78, 30.4], Samsun: [41.29, 36.33], Siirt: [37.93, 41.94], Sinop: [42.03, 35.15],
    Sivas: [39.75, 37.02], "Tekirdağ": [40.98, 27.51], Tokat: [40.31, 36.55], Trabzon: [41.0, 39.72], Tunceli: [39.11, 39.55], "Şanlıurfa": [37.16, 38.8],
    "Uşak": [38.68, 29.41], Van: [38.49, 43.38], Yozgat: [39.82, 34.81], Zonguldak: [41.46, 31.8], Aksaray: [38.37, 34.03], Bayburt: [40.26, 40.23], Karaman: [37.18, 33.22],
    "Kırıkkale": [39.85, 33.51], Batman: [37.88, 41.13], "Şırnak": [37.52, 42.46], "Bartın": [41.64, 32.34], Ardahan: [41.11, 42.7], "Iğdır": [39.92, 44.05],
    Yalova: [40.65, 29.27], "Karabük": [41.2, 32.62], Kilis: [36.72, 37.12], Osmaniye: [37.07, 36.25], "Düzce": [40.84, 31.16],
  },
};

/** The [lat, lng] centroid of a listed city, or null when unknown. */
export function cityCentroid(country: DeliveryCountry, value: string): readonly [number, number] | null {
  return CENTROIDS[country]?.[value] ?? null;
}

/** True when `value` is in the country's city list (exact, case-sensitive: values are the stored ones). */
export function isKnownCity(country: DeliveryCountry, value: string): boolean {
  return SPECS[country].rows.some((r) => r[0] === value);
}

/** The address field a country's city list fills (AE: emirate, TR: province), or null when the form has none. */
export const cityFieldFor = (country: DeliveryCountry): string => SPECS[country].field;

/** The province a city implies, when the list pins it (IR only: a city must sit in its own province). */
export function cityProvinceFill(country: DeliveryCountry, value: string): string | null {
  if (country !== "IR") return null;
  return SPECS[country].rows.find((r) => r[0] === value)?.[1] || null;
}

/** City list for a country: popular ones first (in rank order), then the rest alphabetically. */
export function citiesFor(country: DeliveryCountry): CityDto[] {
  const spec = SPECS[country];
  const out: CityDto[] = spec.rows.map(([value, fill, fa]) => {
    const rank = spec.popular.indexOf(value);
    const faName = fa ?? spec.fa?.[value];
    const stateField = country === "US" ? "state" : country === "CA" ? "province" : country === "IR" ? "province" : null;
    const [lat, lng] = CENTROIDS[country][value] ?? countryCentre(country);
    return {
      lat,
      lng,
      value,
      name: { en: value, ...(faName ? { fa: faName } : {}) },
      popular: rank >= 0 ? rank + 1 : null,
      field: spec.field,
      fill: fill && stateField ? { [stateField]: fill } : {},
    };
  });
  return out.sort((a, b) => (a.popular ?? 999) - (b.popular ?? 999) || a.value.localeCompare(b.value, "en"));
}
