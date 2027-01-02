import { parsePhoneNumberFromString, type CountryCode as PhoneCountry } from "libphonenumber-js/min";
import { z } from "zod";
import { countryCodeSchema } from "./commerce.js";
import { cityFieldFor, cityProvinceFill, isKnownCity } from "./cities.js";

export type DeliveryCountry = z.infer<typeof countryCodeSchema>;
export type PinMode = "none" | "recommended" | "required";

export interface FieldSpec {
  name: string;
  required: boolean;
  /** Regex source (case-insensitive) the normalised value must match. */
  pattern?: string;
  /** Closed list (dropdown). Values are stored as given. */
  options?: readonly string[];
  maxLength?: number;
  /** Mobile keyboard hint for the UI. */
  inputMode?: "text" | "numeric";
}

/** Rough country bounding boxes [minLat, maxLat, minLng, maxLng]; a pin outside is almost certainly a mistake. */
export const COUNTRY_BBOX: Record<DeliveryCountry, readonly [number, number, number, number]> = {
  US: [18, 72, -180, -66],
  CA: [41.6, 83.2, -141.1, -52],
  SE: [55, 69.2, 10.9, 24.3],
  AE: [22.4, 26.2, 51.4, 56.6],
  TR: [35.8, 42.2, 25.6, 44.9],
  IR: [25, 39.8, 44, 63.4],
};

export interface AddressForm {
  fields: readonly FieldSpec[];
  pin: PinMode;
  /** Default country calling region for phone input. */
  phoneRegion: PhoneCountry;
}

export const US_STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD",
  "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD",
  "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
] as const;
export const CA_PROVINCES = ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"] as const;
export const AE_EMIRATES = ["Abu Dhabi", "Dubai", "Sharjah", "Ajman", "Umm Al Quwain", "Ras Al Khaimah", "Fujairah"] as const;
export const TR_PROVINCES = [
  "Adana", "Adıyaman", "Afyonkarahisar", "Ağrı", "Amasya", "Ankara", "Antalya", "Artvin", "Aydın", "Balıkesir", "Bilecik", "Bingöl",
  "Bitlis", "Bolu", "Burdur", "Bursa", "Çanakkale", "Çankırı", "Çorum", "Denizli", "Diyarbakır", "Edirne", "Elazığ", "Erzincan",
  "Erzurum", "Eskişehir", "Gaziantep", "Giresun", "Gümüşhane", "Hakkâri", "Hatay", "Isparta", "Mersin", "İstanbul", "İzmir", "Kars",
  "Kastamonu", "Kayseri", "Kırklareli", "Kırşehir", "Kocaeli", "Konya", "Kütahya", "Malatya", "Manisa", "Kahramanmaraş", "Mardin",
  "Muğla", "Muş", "Nevşehir", "Niğde", "Ordu", "Rize", "Sakarya", "Samsun", "Siirt", "Sinop", "Sivas", "Tekirdağ", "Tokat",
  "Trabzon", "Tunceli", "Şanlıurfa", "Uşak", "Van", "Yozgat", "Zonguldak", "Aksaray", "Bayburt", "Karaman", "Kırıkkale", "Batman",
  "Şırnak", "Bartın", "Ardahan", "Iğdır", "Yalova", "Karabük", "Kilis", "Osmaniye", "Düzce",
] as const;

const text = (name: string, required: boolean, extra: Partial<FieldSpec> = {}): FieldSpec => ({ name, required, maxLength: 120, ...extra });

/** The single source of truth for address forms: validators, API docs and the UI render from this. */
export const ADDRESS_FORMS: Record<DeliveryCountry, AddressForm> = {
  US: {
    pin: "none",
    phoneRegion: "US",
    fields: [
      text("street", true),
      text("unit", false),
      text("city", true),
      text("state", true, { options: US_STATES }),
      text("zip", true, { pattern: "^\\d{5}(-\\d{4})?$", inputMode: "numeric", maxLength: 10 }),
    ],
  },
  CA: {
    pin: "none",
    phoneRegion: "CA",
    fields: [
      text("street", true),
      text("unit", false),
      text("city", true),
      text("province", true, { options: CA_PROVINCES }),
      text("postalCode", true, { pattern: "^[ABCEGHJ-NPRSTVXY]\\d[ABCEGHJ-NPRSTV-Z] \\d[ABCEGHJ-NPRSTV-Z]\\d$", maxLength: 7 }),
    ],
  },
  SE: {
    pin: "none",
    phoneRegion: "SE",
    fields: [
      text("street", true),
      text("apartment", false),
      text("postalCode", true, { pattern: "^\\d{3} \\d{2}$", inputMode: "numeric", maxLength: 6 }),
      text("city", true),
    ],
  },
  AE: {
    pin: "recommended",
    phoneRegion: "AE",
    fields: [
      text("emirate", true, { options: AE_EMIRATES }),
      text("area", true),
      text("building", true),
      text("street", false),
      text("apartment", false),
      text("landmark", false, { maxLength: 240 }),
    ],
  },
  TR: {
    pin: "none",
    phoneRegion: "TR",
    fields: [
      text("province", true, { options: TR_PROVINCES }),
      text("district", true),
      text("neighbourhood", true),
      text("street", true),
      text("buildingNo", true, { maxLength: 20 }),
      text("apartmentNo", false, { maxLength: 20 }),
      text("postalCode", true, { pattern: "^\\d{5}$", inputMode: "numeric", maxLength: 5 }),
    ],
  },
  IR: {
    pin: "recommended",
    phoneRegion: "IR",
    fields: [
      text("province", true),
      text("city", true),
      text("district", true),
      text("mainStreet", true),
      text("sideStreet", false),
      text("plaque", true, { maxLength: 20 }),
      text("floorUnit", false, { maxLength: 40 }),
      text("postalCode", false, { pattern: "^\\d{10}$", inputMode: "numeric", maxLength: 10 }),
      text("landmark", false, { maxLength: 240 }),
    ],
  },
};

const PERSIAN = "۰۱۲۳۴۵۶۷۸۹";
const ARABIC = "٠١٢٣٤٥٦٧٨٩";
/** Persian and Arabic-Indic digits to Latin digits. */
export function latinDigits(s: string): string {
  return s.replace(/[۰-۹٠-٩]/g, (d) => String(PERSIAN.includes(d) ? PERSIAN.indexOf(d) : ARABIC.indexOf(d)));
}

function normalise(country: DeliveryCountry, spec: FieldSpec, raw: string): string {
  let v = raw.trim().replace(/\s+/g, " ");
  if (spec.inputMode === "numeric" || spec.name === "plaque" || (country === "IR" && spec.name === "postalCode")) v = latinDigits(v);
  if (spec.name === "postalCode" && country === "CA") v = v.toUpperCase().replace(/^(\w{3}) ?(\w{3})$/, "$1 $2");
  if (spec.name === "postalCode" && country === "SE") v = v.replace(/^(\d{3}) ?(\d{2})$/, "$1 $2");
  if (spec.name === "state" || (country === "CA" && spec.name === "province")) v = v.toUpperCase();
  return v;
}

export interface AddressIssue {
  path: string;
  message: string;
}
export interface PinInput {
  lat?: number | null;
  lng?: number | null;
  accuracyM?: number | null;
}
export type AddressResult =
  | { ok: true; fields: Record<string, string>; lat: number | null; lng: number | null; accuracyM: number | null; pinRequired: boolean }
  | { ok: false; issues: AddressIssue[] };

/** Validates and normalises a country-specific address. Unknown fields are rejected. */
export function validateAddress(country: DeliveryCountry, fields: Record<string, unknown>, pin: PinInput = {}): AddressResult {
  const form = ADDRESS_FORMS[country];
  const issues: AddressIssue[] = [];
  const out: Record<string, string> = {};
  const known = new Set(form.fields.map((f) => f.name));
  for (const k of Object.keys(fields)) if (!known.has(k)) issues.push({ path: `fields.${k}`, message: "Unknown field" });
  for (const spec of form.fields) {
    const raw = fields[spec.name];
    if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
      if (spec.required) issues.push({ path: `fields.${spec.name}`, message: "Required" });
      continue;
    }
    if (typeof raw !== "string") {
      issues.push({ path: `fields.${spec.name}`, message: "Must be text" });
      continue;
    }
    const v = normalise(country, spec, raw);
    if (spec.maxLength && v.length > spec.maxLength) issues.push({ path: `fields.${spec.name}`, message: "Too long" });
    else if (spec.options && !spec.options.includes(v)) issues.push({ path: `fields.${spec.name}`, message: "Not a valid choice" });
    else if (spec.pattern && !new RegExp(spec.pattern, "i").test(v)) issues.push({ path: `fields.${spec.name}`, message: "Invalid format" });
    else out[spec.name] = v;
  }
  // The city is picked from the country's list (never free text). AE emirate / TR province are already option lists.
  const cityKey = cityFieldFor(country);
  const cityVal = out[cityKey];
  if (cityVal !== undefined && !form.fields.find((f) => f.name === cityKey)?.options) {
    if (!isKnownCity(country, cityVal)) issues.push({ path: `fields.${cityKey}`, message: "Choose a city from the list" });
    else {
      const prov = cityProvinceFill(country, cityVal);
      if (prov && out.province !== undefined && out.province !== prov) issues.push({ path: "fields.province", message: `Province must be ${prov} for ${cityVal}` });
    }
  }
  const hasLat = pin.lat !== undefined && pin.lat !== null;
  const hasLng = pin.lng !== undefined && pin.lng !== null;
  if (hasLat !== hasLng) issues.push({ path: "lat", message: "lat and lng must be given together" });
  else if (hasLat && hasLng) {
    const badLat = pin.lat! < -90 || pin.lat! > 90;
    const badLng = pin.lng! < -180 || pin.lng! > 180;
    if (badLat) issues.push({ path: "lat", message: "Latitude out of range" });
    if (badLng) issues.push({ path: "lng", message: "Longitude out of range" });
    const [la0, la1, ln0, ln1] = COUNTRY_BBOX[country];
    if (!badLat && !badLng && (pin.lat! < la0 || pin.lat! > la1 || pin.lng! < ln0 || pin.lng! > ln1)) issues.push({ path: "lat", message: "Pin is outside this country" });
  } else if (form.pin === "required") issues.push({ path: "lat", message: "A map pin is required for this country" });
  if (issues.length) return { ok: false, issues };
  return {
    ok: true,
    fields: out,
    lat: hasLat ? pin.lat! : null,
    lng: hasLng ? pin.lng! : null,
    accuracyM: hasLat ? (pin.accuracyM ?? null) : null,
    pinRequired: form.pin === "required",
  };
}

/** Parses a phone number to E.164, defaulting to the delivery country's calling code. Returns null when invalid. */
export function normalisePhone(input: string, country: DeliveryCountry): string | null {
  const p = parsePhoneNumberFromString(latinDigits(input.trim()), ADDRESS_FORMS[country].phoneRegion);
  return p?.isValid() ? p.number : null;
}

export const pinSchema = {
  lat: z.number().min(-90).max(90).nullish(),
  lng: z.number().min(-180).max(180).nullish(),
  pinAccuracyM: z.number().int().min(0).max(100000).nullish(),
};

export function addIssues(ctx: z.RefinementCtx, issues: AddressIssue[]): void {
  for (const i of issues) ctx.addIssue({ code: "custom", path: i.path.split("."), message: i.message });
}
