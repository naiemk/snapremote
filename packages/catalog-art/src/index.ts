import { B, ITEMS } from "./items.js";
import { BG, Ctx, PALETTE, type Col } from "./kit.js";

export { PALETTE };
/** Bump when the art changes: the IR seed regenerates its own (seed-made) product images on a version mismatch. */
export const ART_VERSION = 3;
export const CATEGORY_ACCENT: Record<string, Col> = {
  bread: "wheat", staples: "saffron", legumes: "olive", meat: "tomato", dairy: "sky", fruit: "plum", vegetables: "leaf",
  canned: "charcoal", beverages: "teal", nuts: "brown", spices: "saffron", household: "sky", "personal-care": "plum", "senior-care": "teal",
};
/** Three hero items per category scene (centre item last, drawn on top). */
const SCENES: Record<string, [string, string, string]> = {
  bread: ["barbari", "lavash", "sangak"],
  staples: ["oil-liquid", "honey", "rice-irani"],
  legumes: ["chickpeas", "lentils", "kidney-beans"],
  meat: ["eggs", "trout", "chicken-whole"],
  dairy: ["yogurt-low-fat", "doogh", "milk-low-fat"],
  fruit: ["banana", "grapes", "apple"],
  vegetables: ["carrot", "eggplant", "tomato"],
  canned: ["pickles", "tuna", "tomato-paste"],
  beverages: ["mineral-water", "juice", "tea-irani"],
  nuts: ["almond", "pistachio", "walnut"],
  spices: ["saffron", "turmeric", "vinegar"],
  household: ["multi-cleaner", "toilet-paper", "dish-liquid"],
  "personal-care": ["toothpaste", "soap", "shampoo"],
  "senior-care": ["adult-wipes", "moisturizer", "adult-diapers"],
};

export const PRODUCT_KEYS: string[] = Object.keys(ITEMS);
export const CATEGORY_SLUGS: string[] = Object.keys(SCENES);

function frame(accent: Col, items: (c: Ctx) => string): string {
  const c = new Ctx();
  const body = items(c);
  const acc = PALETTE[accent];
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640" width="640" height="640">` +
    `<defs>${c.defs()}</defs>` +
    `<rect width="640" height="640" fill="${BG}"/>` +
    `<circle cx="320" cy="300" r="262" fill="${acc}" opacity="0.16"/>` +
    `<circle cx="320" cy="300" r="212" fill="${acc}" opacity="0.1"/>` +
    `<ellipse cx="320" cy="${B + 14}" rx="190" ry="24" fill="#3B3A3F" opacity="0.14"/>` +
    body +
    `</svg>`
  );
}

export function productArt(key: string): string {
  const it = ITEMS[key];
  if (!it) throw new Error(`unknown art key: ${key}`);
  return frame(CATEGORY_ACCENT[it.cat]!, it.draw);
}

export function categoryArt(slug: string): string {
  const sc = SCENES[slug];
  if (!sc) throw new Error(`unknown category: ${slug}`);
  const place = (c: Ctx, key: string, x: number, s: number, y = B) => `<g transform="translate(${x} ${y}) scale(${s}) translate(-320 ${-B})">${ITEMS[key]!.draw(c)}</g>`;
  return frame(CATEGORY_ACCENT[slug]!, (c) => place(c, sc[0], 175, 0.58) + place(c, sc[1], 465, 0.58) + place(c, sc[2], 320, 0.9, B));
}
