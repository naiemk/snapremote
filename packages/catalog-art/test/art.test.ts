import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { CATEGORY_SLUGS, PRODUCT_KEYS, categoryArt, productArt } from "../src/index.js";

const EMOJI = /\p{Extended_Pictographic}/u;
const all: [string, string][] = [...PRODUCT_KEYS.map((k): [string, string] => [k, productArt(k)]), ...CATEGORY_SLUGS.map((s): [string, string] => [`cat:${s}`, categoryArt(s)])];

describe("catalog art", () => {
  it("covers 14 categories", () => expect(CATEGORY_SLUGS).toHaveLength(14));
  it.each(all)("%s is text-free svg", (_k, svg) => {
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain('viewBox="0 0 640 640"');
    expect(svg).not.toContain("<text");
    expect(EMOJI.test(svg)).toBe(false);
    expect(svg.toLowerCase()).not.toContain("#ef4056");
  });
  it("rasterizes every image", async () => {
    for (const [, svg] of all) {
      const m = await sharp(Buffer.from(svg)).resize(64, 64).raw().toBuffer({ resolveWithObject: true });
      expect(m.info.width).toBe(64);
    }
  });
});
