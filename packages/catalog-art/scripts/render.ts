import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { CATEGORY_SLUGS, PRODUCT_KEYS, categoryArt, productArt } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "../../../apps/shop/public/cat");
mkdirSync(out, { recursive: true });
for (const slug of CATEGORY_SLUGS) writeFileSync(join(out, `${slug}.svg`), categoryArt(slug));
console.log(`wrote ${CATEGORY_SLUGS.length} category svgs to ${out}`);

const dest = process.argv[2];
if (dest) {
  const items = [...CATEGORY_SLUGS.map((s) => categoryArt(s)), ...PRODUCT_KEYS.map((k) => productArt(k))];
  const cell = 200, cols = 10, rows = Math.ceil(items.length / cols);
  const tiles = await Promise.all(items.map(async (svg, i) => ({ input: await sharp(Buffer.from(svg)).resize(cell, cell).png().toBuffer(), left: (i % cols) * cell, top: Math.floor(i / cols) * cell })));
  mkdirSync(dirname(dest), { recursive: true });
  await sharp({ create: { width: cols * cell, height: rows * cell, channels: 3, background: "#ffffff" } }).composite(tiles).png().toFile(dest);
  console.log(`contact sheet ${items.length} images -> ${dest}`);
}
