import { z } from "zod";
import { TR_PROVINCES, type DeliveryCountry } from "./addresses.js";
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
const IR: Spec = {
  field: "city",
  popular: ["Tehran", "Mashhad", "Isfahan", "Shiraz", "Tabriz", "Karaj"],
  rows: [
    ["Tehran", "Tehran", "تهران"], ["Mashhad", "Razavi Khorasan", "مشهد"], ["Isfahan", "Isfahan", "اصفهان"], ["Shiraz", "Fars", "شیراز"], ["Tabriz", "East Azerbaijan", "تبریز"],
    ["Karaj", "Alborz", "کرج"], ["Qom", "Qom", "قم"], ["Ahvaz", "Khuzestan", "اهواز"], ["Kermanshah", "Kermanshah", "کرمانشاه"], ["Urmia", "West Azerbaijan", "ارومیه"],
    ["Rasht", "Gilan", "رشت"], ["Zahedan", "Sistan and Baluchestan", "زاهدان"], ["Kerman", "Kerman", "کرمان"], ["Hamadan", "Hamadan", "همدان"], ["Yazd", "Yazd", "یزد"],
    ["Ardabil", "Ardabil", "اردبیل"], ["Bandar Abbas", "Hormozgan", "بندرعباس"], ["Arak", "Markazi", "اراک"], ["Qazvin", "Qazvin", "قزوین"], ["Zanjan", "Zanjan", "زنجان"],
    ["Sanandaj", "Kurdistan", "سنندج"], ["Gorgan", "Golestan", "گرگان"], ["Sari", "Mazandaran", "ساری"], ["Khorramabad", "Lorestan", "خرم‌آباد"], ["Bushehr", "Bushehr", "بوشهر"],
    ["Birjand", "South Khorasan", "بیرجند"], ["Bojnord", "North Khorasan", "بجنورد"], ["Semnan", "Semnan", "سمنان"], ["Ilam", "Ilam", "ایلام"], ["Yasuj", "Kohgiluyeh and Boyer-Ahmad", "یاسوج"],
    ["Shahrekord", "Chaharmahal and Bakhtiari", "شهرکرد"], ["Kish", "Hormozgan", "کیش"],
  ],
};
const TR_POPULAR = ["İstanbul", "Ankara", "İzmir", "Bursa", "Antalya", "Adana"];
const TR: Spec = {
  field: "province",
  popular: TR_POPULAR,
  rows: TR_PROVINCES.map((p): Row => [p, ""]),
  fa: { "İstanbul": "استانبول", Ankara: "آنکارا", "İzmir": "ازمیر", Bursa: "بورسا", Antalya: "آنتالیا", Adana: "آدانا" },
};

const SPECS: Record<DeliveryCountry, Spec> = { US, CA, SE, AE, TR, IR };

/** City list for a country: popular ones first (in rank order), then the rest alphabetically. */
export function citiesFor(country: DeliveryCountry): CityDto[] {
  const spec = SPECS[country];
  const out: CityDto[] = spec.rows.map(([value, fill, fa]) => {
    const rank = spec.popular.indexOf(value);
    const faName = fa ?? spec.fa?.[value];
    const stateField = country === "US" ? "state" : country === "CA" ? "province" : country === "IR" ? "province" : null;
    return {
      value,
      name: { en: value, ...(faName ? { fa: faName } : {}) },
      popular: rank >= 0 ? rank + 1 : null,
      field: spec.field,
      fill: fill && stateField ? { [stateField]: fill } : {},
    };
  });
  return out.sort((a, b) => (a.popular ?? 999) - (b.popular ?? 999) || a.value.localeCompare(b.value, "en"));
}
