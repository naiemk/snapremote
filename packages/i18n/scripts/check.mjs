/* global console, process */
// Fails when any key present in en is missing (or empty) in sv/fa/tr, or when extra keys exist.
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

const dir = join(dirname(fileURLToPath(import.meta.url)), "../src/messages")
const load = (l) => JSON.parse(readFileSync(join(dir, `${l}.json`), "utf8"))
const en = load("en")
let bad = 0
for (const l of ["sv", "fa", "tr"]) {
  const c = load(l)
  for (const k of Object.keys(en)) if (typeof c[k] !== "string" || c[k].trim() === "") { console.error(`${l}: missing key ${k}`); bad++ }
  for (const k of Object.keys(c)) if (!(k in en)) { console.error(`${l}: extra key ${k}`); bad++ }
}
if (bad) { console.error(`i18n:check failed (${bad} problems)`); process.exit(1) }
console.log(`i18n:check ok (${Object.keys(en).length} keys x 4 locales)`)
