// Builds Khonevadeh brand assets (SVG, PNG, ICO, OG image) for apps/shop and apps/backoffice.
// Run: node scripts/brand/build-icons.mjs   (needs sharp; resolved from apps/api)
// Keep K_PATH in sync with packages/ui/src/components/logo.tsx.
import { createRequire } from "node:module"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const sharp = createRequire(join(root, "apps/api/package.json"))("sharp")

const GREEN = "#146347"
const K_PATH = "M150 120H218V392H150ZM218 262L318 120H402L290 282ZM258 236L404 392H318L218 286Z"

const scaled = (size, scale, rx) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512"><rect width="512" height="512" rx="${rx}" fill="${GREEN}"/><g transform="translate(256 256) scale(${scale}) translate(-256 -256)"><path d="${K_PATH}" fill="#fff" stroke="#fff" stroke-width="14" stroke-linejoin="round"/></g></svg>`

const out = {
  shop: join(root, "apps/shop/app"),
  backoffice: join(root, "apps/backoffice/app"),
}
const pub = { shop: join(root, "apps/shop/public"), backoffice: join(root, "apps/backoffice/public") }

const png = (svg, size) => sharp(Buffer.from(svg), { density: 384 }).resize(size, size).png().toBuffer()

const ico = (images) => {
  const head = Buffer.alloc(6)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(images.length, 4)
  let offset = 6 + images.length * 16
  const dir = images.map(({ size, buf }) => {
    const e = Buffer.alloc(16)
    e[0] = size
    e[1] = size
    e.writeUInt16LE(1, 4)
    e.writeUInt16LE(32, 6)
    e.writeUInt32LE(buf.length, 8)
    e.writeUInt32LE(offset, 12)
    offset += buf.length
    return e
  })
  return Buffer.concat([head, ...dir, ...images.map((i) => i.buf)])
}

const iconSvg = scaled(512, 1, 116)
const small = scaled(512, 1.08, 116) // slightly larger K for tiny sizes
const maskable = scaled(512, 0.72, 0) // full-bleed, K inside the safe zone
const apple = scaled(512, 1, 0) // iOS rounds the corners itself

const ogSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="#f4f8f5"/><rect x="0" y="582" width="1200" height="48" fill="${GREEN}"/><g transform="translate(120 155) scale(0.6)"><rect width="512" height="512" rx="116" fill="${GREEN}"/><path d="${K_PATH}" fill="#fff" stroke="#fff" stroke-width="14" stroke-linejoin="round"/></g><text x="465" y="345" font-family="Arial, Helvetica, sans-serif" font-weight="800" font-size="104" fill="#0f3d2c">Khonevadeh</text><text x="469" y="410" font-family="Arial, Helvetica, sans-serif" font-weight="600" font-size="34" letter-spacing="6" fill="#4b6b5d">KHONEVADEH.COM</text></svg>`

for (const app of ["shop", "backoffice"]) {
  mkdirSync(out[app], { recursive: true })
  mkdirSync(join(pub[app], "brand"), { recursive: true })
  writeFileSync(join(out[app], "icon.svg"), iconSvg)
  writeFileSync(join(out[app], "favicon.ico"), ico([{ size: 16, buf: await png(small, 16) }, { size: 32, buf: await png(small, 32) }, { size: 48, buf: await png(iconSvg, 48) }]))
  writeFileSync(join(out[app], "apple-icon.png"), await png(apple, 180))
  writeFileSync(join(out[app], "opengraph-image.png"), await sharp(Buffer.from(ogSvg)).png().toBuffer())
  writeFileSync(join(pub[app], "brand", "icon-192.png"), await png(iconSvg, 192))
  writeFileSync(join(pub[app], "brand", "icon-512.png"), await png(iconSvg, 512))
  writeFileSync(join(pub[app], "brand", "icon-maskable-512.png"), await png(maskable, 512))
}
console.log("brand assets written")
